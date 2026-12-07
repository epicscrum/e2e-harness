/**
 * EPIC-E2E-PERF-004 (Subtask C): validate the `--base=<sha>` diff base for scripts/e2e-select.mjs.
 * An all-zero SHA (new branch / first push), an unknown commit (force-push, shallow clone) or a
 * missing value must never yield an empty diff, so we fall back to origin/main, else a full run.
 */
import { execFileSync } from "node:child_process";

export const FALLBACK_REF = "origin/main";

/** True for empty values and the all-zero SHA GitHub sends as `github.event.before`. */
export const isZeroSha = (sha) => !sha || /^0+$/.test(String(sha).trim());

/** `git cat-file -e <ref>^{commit}`: does this ref resolve to a commit in the local clone? */
export function commitExists(ref) {
  try {
    execFileSync("git", ["cat-file", "-e", `${ref}^{commit}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {string | undefined} base value of --base (undefined = flag not given)
 * @param {{ verify?: (ref: string) => boolean }} [opts]
 * @returns {{ ref: string | null, fallback: boolean, full: boolean, reason: string }}
 *   ref = what to diff against (null = default develop diff); full = escalate to the full tier.
 */
export function resolveBase(base, { verify = commitExists } = {}) {
  if (base === undefined) return { ref: null, fallback: false, full: false, reason: "" };
  const sha = String(base).trim();
  if (!isZeroSha(sha) && verify(sha)) return { ref: sha, fallback: false, full: false, reason: "" };
  const why = isZeroSha(sha) ? "all-zero or empty base SHA" : `base ${sha} is not a known commit`;
  if (verify(FALLBACK_REF)) return { ref: FALLBACK_REF, fallback: true, full: false, reason: `${why}; diffing against ${FALLBACK_REF}` };
  return { ref: null, fallback: true, full: true, reason: `${why} and ${FALLBACK_REF} is unavailable; escalating to full` };
}
