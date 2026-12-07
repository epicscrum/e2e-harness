/**
 * Generic 3-tier E2E selection. Everything app-specific arrives through the parsed manifest
 * (see manifest.mjs); nothing here names a domain, route, spec or project.
 *   Tier 1 changed : specs for the domains the diff touches
 *   Tier 2 gate    : Tier 1 + the route sweep + critical specs; skips @email specs unless an
 *                    emailDomains file changed; escalates to Tier 3 when shared core changed
 *   Tier 3 full    : everything
 *   auto           : full on develop/main/master, gate on any other branch
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

export const READONLY_GREP = "^(?!.*@mutation).*(?:@visual|@readonly)";
export const MUTATION_GREP = "@mutation|^(?!.*(?:@visual|@readonly))";
export const READONLY_WORKERS = 3;
export const PERSONA_MUTATION_TAG = "@persona-mutation";

export const norm = (f) => f.replace(/\\/g, "/").replace(/^\.\//, "");
/** Anchored prefix regex for a literal root such as `src/tests/e2e/`. */
const rootPrefix = (root) => new RegExp(`^${root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
export const autoTier = (branch) => (/^(develop|main|master)$/.test(branch) ? "full" : "gate");
export const hasExplicitFilter = (args) => args.some((a) => /^--(grep|grep-invert|list|project)\b/.test(a) || !a.startsWith("-"));

const gitLines = (args) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").map((l) => l.trim()).filter(Boolean);
  } catch {
    return null;
  }
};
export { gitLines as git };

/** Reads explicit `e2e_specs` from DISPATCH.json (top-level or per builder_queue item). */
export function readDispatchE2eSpecs(e2eRoot, dispatchPath = ".agent-relay/DISPATCH.json") {
  if (!existsSync(dispatchPath)) return [];
  try {
    const raw = JSON.parse(readFileSync(dispatchPath, "utf8"));
    const top = Array.isArray(raw?.e2e_specs) ? raw.e2e_specs : [];
    const queue = Array.isArray(raw?.builder_queue) ? raw.builder_queue.flatMap((i) => (Array.isArray(i?.e2e_specs) ? i.e2e_specs : [])) : [];
    return [...new Set([...top, ...queue].map((s) => norm(String(s)).replace(rootPrefix(e2eRoot), "")).filter(Boolean))];
  } catch {
    return [];
  }
}

/** Changed files: branch diff + working tree + untracked, else DISPATCH allowed_files. */
export function detectChangedFiles(baseRef = null, dispatchPath = ".agent-relay/DISPATCH.json") {
  const branchDiff = baseRef
    ? gitLines(["diff", "--name-only", `${baseRef}...HEAD`])
    : (gitLines(["diff", "--name-only", "develop...HEAD"]) ?? gitLines(["diff", "--name-only", "origin/develop...HEAD"]));
  const files = [...(branchDiff ?? []), ...(gitLines(["diff", "--name-only", "HEAD"]) ?? []), ...(gitLines(["ls-files", "--others", "--exclude-standard"]) ?? [])];
  const unique = [...new Set(files.map(norm))].filter((f) => f !== ".vscode/settings.json");
  if (unique.length > 0 || branchDiff) return unique;
  if (!existsSync(dispatchPath)) return [];
  const allowed = JSON.parse(readFileSync(dispatchPath, "utf8"))?.scope_boundary?.allowed_files ?? [];
  return allowed.map((g) => norm(g).replace(/\/?\*\*.*$/, ""));
}

/** Binds the pure selection functions to one parsed manifest. */
export function createSelector(manifest) {
  const { e2eRoot, appSourceRoot, testSourceRoot, sweepSpec, criticalSpecs, emailTag, emailDomains, lanePoolSizes } = manifest;
  const personaSweepSpecs = manifest.personaTracks.map((t) => t.sweepSpec);
  /** Left out of the parallel mutation pass: they run in their own serial passes. */
  const mutationInvert = `${PERSONA_MUTATION_TAG}|${emailTag}`;

  /** Mutation-pass workers: E2E_WORKERS (default 1) capped at the lane's pool size. */
  const mutationWorkers = (env = process.env) => {
    const requested = Math.floor(Number(env.E2E_WORKERS));
    const wanted = Number.isFinite(requested) && requested >= 1 ? requested : 1;
    return Math.min(wanted, lanePoolSizes[(env.E2E_LANE ?? "local").trim().toLowerCase()] ?? 1);
  };

  const isSharedCore = (file) => manifest.sharedCoreRules.some((re) => re.test(norm(file)));

  /** Domains + spec fragments one changed file maps to. */
  function mapFile(file) {
    const f = norm(file);
    if (f.startsWith(e2eRoot) && f.endsWith(".spec.ts")) return { domains: ["e2e-spec"], specs: [f.slice(e2eRoot.length)] };
    if (manifest.infra.test(f)) return { domains: ["e2e-infra"], specs: [] };
    if (!f.startsWith(appSourceRoot) || f.startsWith(testSourceRoot)) return { domains: [], specs: [] };
    const hits = manifest.rules.filter((r) => r.re.test(f));
    return { domains: hits.map((r) => r.domain), specs: hits.flatMap((r) => r.specs) };
  }

  /** Changed app files that match no domain rule and are not shared core: Tier 1 cannot cover them. */
  const findUnmappedSrcFiles = (files) =>
    files.map(norm).filter((f) => f.startsWith(appSourceRoot) && !f.startsWith(testSourceRoot) && !isSharedCore(f) && mapFile(f).domains.length === 0);

  /** Pure tier resolution. `requested` is changed | gate | full | auto. */
  /** @param {{ requested?: string, files?: string[], branch?: string, noEscalate?: boolean, extraSpecs?: string[] }} [input] */
  function resolveSelection({ requested = "auto", files = [], branch = "", noEscalate = false, extraSpecs = [] } = {}) {
    const tier = requested === "auto" ? autoTier(branch) : requested;
    const mapped = files.map(mapFile);
    const domains = [...new Set(mapped.flatMap((m) => m.domains))];
    const sharedCore = files.filter(isSharedCore);
    const base = { requested, domains, sharedCore, escalated: false, reason: "", grepInvert: [] };
    if (tier === "full") return { ...base, tier, filters: [] };
    if (tier === "gate" && sharedCore.length > 0 && !noEscalate) {
      return { ...base, tier: "full", filters: [], escalated: true, reason: `shared core changed: ${sharedCore.join(", ")}` };
    }
    const skippedReason = tier === "gate" && sharedCore.length > 0 && noEscalate ? `shared-core escalation skipped (--no-escalate: ${sharedCore.join(", ")})` : "";
    const domainSpecs = mapped.flatMap((m) => m.specs);
    const normalizedExtra = extraSpecs.map((s) => norm(s).replace(rootPrefix(e2eRoot), "")).filter(Boolean);
    const extras = tier === "gate" ? [sweepSpec, ...criticalSpecs] : [];
    const emailChanged = domains.some((d) => emailDomains.includes(d));
    const grepInvert = tier === "gate" && !emailChanged ? [emailTag] : [];
    return { ...base, tier, reason: skippedReason, grepInvert, filters: [...new Set([...domainSpecs, ...normalizedExtra, ...extras])] };
  }

  /** Playwright passes: gate/full split into read-only, mutation, serial-personas and email-tail passes. */
  function buildPasses(sel, { parallel = true, env = process.env } = {}) {
    const args = [...sel.filters, ...sel.grepInvert.map((g) => `--grep-invert=${g}`)];
    if (!parallel || !["gate", "full"].includes(sel.tier)) return [{ name: "all", env: {}, args }];
    return [
      { name: "read-only sweep", env: { E2E_WORKERS: String(READONLY_WORKERS), E2E_PROJECT_GREP: READONLY_GREP }, args },
      { name: "mutation", env: { E2E_WORKERS: String(mutationWorkers(env)), E2E_PROJECT_GREP: MUTATION_GREP, E2E_PROJECT_GREP_INVERT: mutationInvert }, args },
      { name: "serial personas", env: { E2E_WORKERS: "1", E2E_SERIAL_PASS: "1" }, args: [...args, "--pass-with-no-tests"] },
      { name: "email tail", env: { E2E_WORKERS: "1", E2E_PROJECT_GREP: emailTag }, args: [...args, "--pass-with-no-tests"] },
    ];
  }

  return {
    manifest, personaSweepSpecs, mutationInvert, mutationWorkers, isSharedCore, mapFile,
    findUnmappedSrcFiles, resolveSelection, buildPasses, autoTier, hasExplicitFilter,
  };
}
