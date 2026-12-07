/**
 * Playwright globalSetup run guard. Two agents/IDEs sharing one E2E port would silently attach to
 * each other's dev server and fight over auth state. The guard takes a per-(port, lane) lock in the
 * OS temp dir (shared by every checkout and worktree on the machine) and fails fast, naming the
 * other run, while a live run holds it. Stale locks (dead PID) are overwritten.
 *
 * Lock: `<tmp>/<lockPrefix>-<port>-<lane>.lock` -> JSON { pid, port, lane, cwd, agent, startedAt }
 * Overrides: `<skipEnv>=1`, or delete the lock file (needed only if the OS recycled the dead PID).
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface RunGuardOptions {
  /** Lock file prefix, e.g. `my-app-e2e`. */
  readonly lockPrefix: string;
  /** Resolves the active lane (usually `fixture.resolveLane`). */
  readonly resolveLane: (env?: Readonly<Record<string, string | undefined>>) => string;
  /** Env var that publishes the port. Default `E2E_RESOLVED_PORT`. */
  readonly portEnv?: string;
  /** Env var that disables the guard when `1`. Default `E2E_SKIP_RUN_GUARD`. */
  readonly skipEnv?: string;
  /** Env var labelling the holder. Default `E2E_AGENT`. */
  readonly agentEnv?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly tmpDir?: string;
}

export interface LockRecord {
  readonly pid: number;
  readonly port: string;
  readonly lane?: string;
  readonly cwd: string;
  readonly agent: string | null;
  readonly startedAt: string;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM = process exists but belongs to another user -> still alive.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Returns a globalSetup function; its resolved value is the teardown that releases the lock. */
export function createRunGuard(options: RunGuardOptions): () => Promise<() => Promise<void>> {
  const env = options.env ?? process.env;
  const noop = async () => {};
  return async () => {
    if (env[options.skipEnv ?? "E2E_SKIP_RUN_GUARD"] === "1") return noop;
    const port = env[options.portEnv ?? "E2E_RESOLVED_PORT"];
    if (!port) return noop; // the config did not publish a port; do not guess.

    const lane = options.resolveLane(env);
    const lockFile = path.join(options.tmpDir ?? os.tmpdir(), `${options.lockPrefix}-${port}-${lane}.lock`);
    const mine: LockRecord = {
      pid: process.pid,
      port,
      lane,
      cwd: process.cwd(),
      agent: env[options.agentEnv ?? "E2E_AGENT"] || null,
      startedAt: new Date().toISOString(),
    };

    if (fs.existsSync(lockFile)) {
      let other: LockRecord | null = null;
      try {
        other = JSON.parse(fs.readFileSync(lockFile, "utf8")) as LockRecord;
      } catch {
        other = null; // corrupt lock -> treat as stale
      }
      if (other && other.pid !== process.pid && isAlive(other.pid)) {
        throw new Error(
          [
            `E2E port ${port} (lane ${lane}) is already in use by another Playwright run.`,
            `   holder: pid ${other.pid}${other.agent ? ` (${other.agent})` : ""}, started ${other.startedAt}`,
            `   checkout: ${other.cwd}`,
            `Wait for it to finish, use another lane, or use a worktree port. If that run is gone`,
            `(recycled PID), delete ${lockFile} or set ${options.skipEnv ?? "E2E_SKIP_RUN_GUARD"}=1.`,
          ].join("\n")
        );
      }
      fs.rmSync(lockFile, { force: true });
    }

    fs.writeFileSync(lockFile, JSON.stringify(mine, null, 2), { flag: "wx" });

    return async () => {
      try {
        const current = JSON.parse(fs.readFileSync(lockFile, "utf8")) as LockRecord;
        if (current.pid === process.pid) fs.rmSync(lockFile, { force: true });
      } catch {
        /* lock already gone */
      }
    };
  };
}
