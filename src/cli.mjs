#!/usr/bin/env node
/**
 * Generic e2e-select CLI. Flags: --tier=changed|gate|full|auto  --files=a,b  --base=<sha>
 * --pass=a,b  --require-tags=@tag1,@tag2  --dry-run  --no-escalate  --no-parallel-sweep
 * (anything else passes through to Playwright; one that already filters switches the tier off).
 * Manifest: ./e2e.domains.json, or E2E_DOMAINS_MANIFEST.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { resolveBase } from "./base-sha.mjs";
import { loadManifest } from "./manifest.mjs";
import { checkLocalFirebaseEnv, filterPassesByFlag, verifyRequiredTagsNonEmpty } from "./preflight.mjs";
import { createSelector, detectChangedFiles, git, readDispatchE2eSpecs } from "./select-core.mjs";

async function prewarmRemoteBaseUrl(baseUrl, prewarmPath = "/") {
  if (!baseUrl) return;
  const target = `${baseUrl.replace(/\/$/, "")}${prewarmPath}`;
  console.log(`[e2e-select] Pre-warming remote server: ${target}`);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(target, { signal: AbortSignal.timeout(25_000) });
      console.log(`[e2e-select] Pre-warm response: HTTP ${res.status}`);
      if (res.ok) return;
    } catch (err) {
      console.log(`[e2e-select] Pre-warm attempt ${attempt} note: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** Runs the selector for one manifest. Exits the process with the worst Playwright status. */
export async function runCli(selector, argv = process.argv.slice(2)) {
  const { manifest } = selector;
  const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const base = resolveBase(flag("base"));
  const requested = base.full ? "full" : (flag("tier") ?? "auto");
  const explicitFiles = flag("files")?.split(",").filter(Boolean);
  const noEscalate = argv.includes("--no-escalate");
  const parallel = !argv.includes("--no-parallel-sweep");
  const passFlag = flag("pass");
  const requireTags = flag("require-tags")?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  const passthrough = argv.filter((a) => !/^--(tier|files|base|pass|require-tags)=/.test(a) && !["--dry-run", "--no-escalate", "--no-parallel-sweep"].includes(a));
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"])?.[0] ?? "";

  const explicit = selector.hasExplicitFilter(passthrough);
  const files = explicit ? [] : (explicitFiles ?? detectChangedFiles(base.ref));
  const extraSpecs = explicit ? [] : readDispatchE2eSpecs(manifest.e2eRoot);
  const sel = explicit
    ? { tier: "custom", filters: [], domains: [], sharedCore: [], escalated: false, reason: "", grepInvert: [] }
    : selector.resolveSelection({ requested, files, branch, noEscalate, extraSpecs });

  if (base.reason) console.warn(`[e2e-select] WARNING: ${base.reason}`);
  const unmapped = selector.findUnmappedSrcFiles(files);
  if (unmapped.length > 0) console.warn(`[e2e-select] WARNING: no domain rule or shared-core match for ${unmapped.length} src file(s): ${unmapped.slice(0, 8).join(", ")}${unmapped.length > 8 ? ", ..." : ""}`);
  console.log(`[e2e-select] tier=${sel.tier}${sel.reason ? ` (${sel.reason})` : ""} branch=${branch || "?"} domains=${sel.domains.join(",") || "-"}`);
  if (sel.filters.length > 0) console.log(`[e2e-select] specs:\n  ${sel.filters.join("\n  ")}`);
  let passes = selector.buildPasses(sel, { parallel });
  try {
    passes = filterPassesByFlag(passes, passFlag);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  if (sel.grepInvert.length > 0) console.log(`[e2e-select] skipping ${sel.grepInvert.join(", ")} specs (no ${manifest.emailDomains.join("/")} change)`);
  if (passes.length > 1) console.log(`[e2e-select] passes: ${passes.map((p) => `${p.name} (workers=${p.env.E2E_WORKERS})`).join(" -> ")}`);
  if (argv.includes("--dry-run")) return;
  // Empty-domain guard: a Tier 1 diff that maps to no spec must not fall through to "run everything".
  if (sel.tier === "changed" && sel.filters.length === 0) {
    console.log("[e2e-select] No diff-mapped E2E specs for this change; nothing to run.");
    return;
  }
  const envWarning = checkLocalFirebaseEnv();
  if (envWarning) console.warn(envWarning);
  if (requireTags.length > 0) {
    const tagCheck = verifyRequiredTagsNonEmpty({ playwrightConfig: manifest.playwrightConfig, requiredTags: requireTags });
    if (!tagCheck.ok) {
      console.error(`[e2e-select] Non-vacuous gate check failed: 0 Playwright tests matched required tag(s): ${tagCheck.missing.join(", ")}`);
      process.exit(1);
    }
  }
  const resolvedBaseUrl = process.env.E2E_BASE_URL || (sel.tier === "full" ? manifest.stagingBaseUrl : undefined);
  if (!process.env.E2E_BASE_URL && resolvedBaseUrl) console.log(`[e2e-select] defaulting E2E_BASE_URL to staging: ${resolvedBaseUrl}`);
  await prewarmRemoteBaseUrl(resolvedBaseUrl, manifest.prewarmPath);
  let status = 0;
  for (let i = 0; i < passes.length; i += 1) {
    const pass = passes[i];
    if (passes.length > 1) console.log(`[e2e-select] pass: ${pass.name}`);
    const slug = pass.name.replace(/[^a-z0-9-]+/gi, "-");
    const isolationEnv =
      passes.length > 1
        ? {
            E2E_PASS_NAME: pass.name,
            PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/${slug}`,
            PLAYWRIGHT_OUTPUT_DIR: `test-results/${slug}`,
            ...(i > 0 ? { E2E_REUSE_AUTH: "1" } : {}),
          }
        : { E2E_PASS_NAME: pass.name };
    const run = spawnSync(process.execPath, ["node_modules/playwright/cli.js", "test", `--config=${manifest.playwrightConfig}`, ...pass.args, ...passthrough], {
      stdio: "inherit",
      env: { ...process.env, ...isolationEnv, ...(resolvedBaseUrl ? { E2E_BASE_URL: resolvedBaseUrl } : {}), E2E_TIER: sel.tier, ...pass.env },
    });
    status = status || (run.status ?? 1);
  }
  process.exit(status);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runCli(createSelector(loadManifest(process.env.E2E_DOMAINS_MANIFEST ?? "e2e.domains.json")));
}
