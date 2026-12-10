#!/usr/bin/env node
/**
 * 4-branch model validator for `@epicscrum/e2e-harness` (v1.1.0).
 * Enforces lowercase `main` (preventing Windows/GitHub `Main` vs `main` drift)
 * and optionally verifies `develop` and `staging` branches exist.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export function checkBranchModel(refs, { requireStaging = false } = {}) {
  const errors = [];
  const names = refs.map((r) => r.trim()).filter(Boolean);
  const shortNames = names.map((r) =>
    r.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/origin\//, "")
  );

  if (shortNames.includes("Main")) {
    errors.push(
      "Uppercase branch 'Main' detected. Rename to lowercase 'main' (Git on Windows treats Main/main as identical, GitHub does not)."
    );
  }
  if (!shortNames.includes("main")) {
    errors.push("Required lowercase branch 'main' was not found.");
  }
  if (!shortNames.includes("develop")) {
    errors.push("Required branch 'develop' was not found.");
  }
  if (requireStaging && !shortNames.includes("staging")) {
    errors.push("Required branch 'staging' was not found (--require-staging).");
  }

  return { ok: errors.length === 0, errors };
}

function listGitRefs() {
  const out = execFileSync(
    "git",
    ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"],
    { encoding: "utf8" }
  );
  return out.split(/\r?\n/).filter(Boolean);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const requireStaging = process.argv.includes("--require-staging");
  const result = checkBranchModel(listGitRefs(), { requireStaging });
  if (!result.ok) {
    for (const err of result.errors) console.error(`[e2e-branch-guard] ERROR: ${err}`);
    process.exit(1);
  }
  console.log("[e2e-branch-guard] PASS: branch model is valid (lowercase main, develop" + (requireStaging ? ", staging" : "") + ").");
}
