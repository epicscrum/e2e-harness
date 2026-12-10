/**
 * Preflight & non-vacuous gate checks for `@epicscrum/e2e-harness` (v1.1.0).
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

/** Warns when running locally without `.env.local` or Firebase client config. */
export function checkLocalFirebaseEnv({ env = process.env, cwd = process.cwd() } = {}) {
  if (env.CI === "true") return null;
  const hasEnvLocal = existsSync(`${cwd}/.env.local`);
  if (!hasEnvLocal && !env.NEXT_PUBLIC_FIREBASE_API_KEY) {
    return "[e2e-select] WARNING: .env.local not found and NEXT_PUBLIC_FIREBASE_API_KEY is unset; pages may fail with auth/invalid-api-key.";
  }
  return null;
}

/** Filters `passes` by comma-separated `--pass=` tokens; throws if tokens match nothing. */
export function filterPassesByFlag(passes, passFlag) {
  if (!passFlag) return passes;
  const tokens = passFlag
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return passes;
  const matched = passes.filter((p) =>
    tokens.some((tok) => p.name.toLowerCase().includes(tok))
  );
  if (matched.length === 0) {
    throw new Error(
      `[e2e-select] --pass=${passFlag} matched 0 passes (available: ${passes.map((p) => p.name).join(", ")}).`
    );
  }
  return matched;
}

/** Verifies each required tag matches >= 1 Playwright test (`--list`), preventing vacuous gates. */
export function verifyRequiredTagsNonEmpty({
  playwrightConfig,
  requiredTags,
  env = process.env,
}) {
  if (!requiredTags || requiredTags.length === 0) return { ok: true, missing: [] };
  const missing = [];
  for (const tag of requiredTags) {
    const res = spawnSync(
      process.execPath,
      ["node_modules/playwright/cli.js", "test", `--config=${playwrightConfig}`, `--grep=${tag}`, "--list"],
      { encoding: "utf8", env }
    );
    const lines = (res.stdout ?? "")
      .split(/\r?\n/)
      .filter((l) => l.trim().startsWith("["));
    if (lines.length === 0) {
      missing.push(tag);
    }
  }
  return { ok: missing.length === 0, missing };
}
