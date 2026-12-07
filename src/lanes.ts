/**
 * Pools + Lanes: maps `(lane, parallelIndex)` to one dedicated sandbox tenant so `@mutation` specs
 * can run on several workers without sharing data. Pure Node (no Playwright import).
 *
 * The lookup key is `testInfo.parallelIndex` (0..workers-1), NEVER `workerIndex`: a retry restarts
 * the worker with a new, ever-growing `workerIndex`, which would run off the end of the pool.
 *
 * Every address is a `+...sandbox@` alias (see seeder.ts#isSandboxEmail); the shared password comes
 * only from the configured environment variable. App specifics arrive through `LanePoolConfig`.
 */
import * as path from "node:path";

/** How a secondary persona maps to a tenant: its own, none (platform admin) or the primary pool tenant. */
export type PersonaOrgPolicy = "own" | "none" | "primary-pool";

export interface LanePoolConfig<Lane extends string, Persona extends string> {
  /** Lane name -> number of pool tenants (= max parallel mutation workers). */
  readonly lanes: Readonly<Record<Lane, number>>;
  /** Secondary persona -> tenant policy. Key order is the provisioning order. */
  readonly personas: Readonly<Record<Persona, PersonaOrgPolicy>>;
  /** Lane used when `E2E_LANE` is unset. Defaults to the first lane. */
  readonly defaultLane?: Lane;
  /** Sandbox mailbox for plus-addressing: `local+alias@domain`. */
  readonly mailbox: { readonly local: string; readonly domain: string };
  /** Tenant id prefix: `<prefix>_<lane>_<slot>`. Default `org_e2e`. */
  readonly orgPrefix?: string;
  /** Directory of Playwright storage-state files. Default `<cwd>/src/tests/e2e/.auth`. */
  readonly authDir?: string;
  /** Env var holding the shared sandbox password. Default `E2E_POOL_PASSWORD`. */
  readonly passwordEnv?: string;
  /** Env var naming the active lane. Default `E2E_LANE`. */
  readonly laneEnv?: string;
  /** Command shown when a lane is not provisioned. `{lane}` is replaced. */
  readonly seedCommand?: string;
}

type EnvLike = Readonly<Record<string, string | undefined>>;

export interface LaneAccount<Lane extends string = string> {
  readonly lane: Lane;
  /** `w1`.. for pool workers, the persona key for secondary accounts. */
  readonly slot: string;
  readonly email: string;
  /** Tenant id; `null` for a persona with no tenant. */
  readonly orgId: string | null;
  readonly authFile: string;
}

export interface LaneCredentials<Lane extends string = string> extends LaneAccount<Lane> {
  readonly password: string;
}

const slug = (value: string): string => value.replace(/_/g, "-");

export function createLanePoolFixture<Lane extends string, Persona extends string>(config: LanePoolConfig<Lane, Persona>) {
  const lanes = Object.keys(config.lanes) as Lane[];
  if (lanes.length === 0) throw new Error("createLanePoolFixture: at least one lane is required.");
  const personas = Object.keys(config.personas) as Persona[];
  const defaultLane = config.defaultLane ?? lanes[0];
  const orgPrefix = config.orgPrefix ?? "org_e2e";
  const passwordEnv = config.passwordEnv ?? "E2E_POOL_PASSWORD";
  const laneEnv = config.laneEnv ?? "E2E_LANE";
  const authDir = config.authDir ?? path.join(process.cwd(), "src", "tests", "e2e", ".auth");
  const seedCommand = config.seedCommand ?? "npx tsx scripts/seed-e2e-sandboxes.ts --lane={lane} --commit";
  const poolSize = (lane: Lane): number => config.lanes[lane];

  /** The active lane. Unset -> default; an unknown value is a hard error. */
  function resolveLane(env: EnvLike = process.env): Lane {
    const raw = env[laneEnv]?.trim().toLowerCase();
    if (!raw) return defaultLane;
    if ((lanes as readonly string[]).includes(raw)) return raw as Lane;
    throw new Error(`Unknown ${laneEnv} "${env[laneEnv]}". Use one of: ${lanes.join(", ")}.`);
  }

  /** Zero-based pool slot for a worker. Out-of-range is an error, never a wrap-around. */
  function poolSlotFor(lane: Lane, parallelIndex: number): number {
    const size = poolSize(lane);
    if (!Number.isInteger(parallelIndex) || parallelIndex < 0) {
      throw new RangeError(`parallelIndex must be an integer >= 0, got ${parallelIndex}.`);
    }
    if (parallelIndex >= size) {
      throw new RangeError(`parallelIndex ${parallelIndex} exceeds the ${lane} pool (${size} orgs). Lower E2E_WORKERS to ${size} or less.`);
    }
    return parallelIndex;
  }

  /** Workers a lane can run without two of them sharing a tenant. */
  const laneWorkerCap = (lane: Lane, requested: number): number => {
    const wanted = Number.isFinite(requested) && requested >= 1 ? Math.floor(requested) : 1;
    return Math.min(wanted, poolSize(lane));
  };

  const accountFor = (lane: Lane, slot: string, orgId: string | null): LaneAccount<Lane> => ({
    lane,
    slot,
    email: `${config.mailbox.local}+e2e-${slug(lane)}-${slug(slot)}-sandbox@${config.mailbox.domain}`,
    orgId,
    authFile: path.join(authDir, `${lane}-${slot}.json`),
  });

  /** The pool account for `(lane, parallelIndex)`: `<authDir>/<lane>-w<N>.json`, `<orgPrefix>_<lane>_w<N>`. */
  function getPoolAccount(lane: Lane, parallelIndex: number): LaneAccount<Lane> {
    const slot = `w${poolSlotFor(lane, parallelIndex) + 1}`;
    return accountFor(lane, slot, `${orgPrefix}_${lane}_${slot}`);
  }

  const listPoolAccounts = (lane: Lane): LaneAccount<Lane>[] => Array.from({ length: poolSize(lane) }, (_, i) => getPoolAccount(lane, i));

  /** The lane's single account for a secondary persona, per its tenant policy. */
  function getPersonaAccount(lane: Lane, persona: Persona): LaneAccount<Lane> {
    const policy = config.personas[persona];
    if (policy === "none") return accountFor(lane, persona, null);
    if (policy === "primary-pool") return accountFor(lane, persona, getPoolAccount(lane, 0).orgId);
    return accountFor(lane, persona, `${orgPrefix}_${lane}_${persona}`);
  }

  /** Every account the lane owns (pool + secondary personas): what the seeder provisions. */
  const listLaneAccounts = (lane: Lane): LaneAccount<Lane>[] => [...listPoolAccounts(lane), ...personas.map((p) => getPersonaAccount(lane, p))];

  /** Adds the shared password; `null` when the password variable is unset/blank. */
  function withPassword(account: LaneAccount<Lane>, env: EnvLike = process.env): LaneCredentials<Lane> | null {
    const password = env[passwordEnv]?.trim();
    return password ? { ...account, password } : null;
  }

  const resolvePoolCredentials = (lane: Lane, parallelIndex: number, env: EnvLike = process.env) =>
    withPassword(getPoolAccount(lane, parallelIndex), env);

  const personaSkipHint = (account: LaneAccount<Lane>): string =>
    `${account.lane}/${account.slot} not configured: set ${passwordEnv} and run "${seedCommand.replace("{lane}", account.lane)}"`;

  return {
    lanes: lanes as readonly Lane[],
    personas: personas as readonly Persona[],
    defaultLane,
    laneSizes: config.lanes,
    authDir,
    passwordEnv,
    resolveLane, poolSlotFor, laneWorkerCap, getPoolAccount, listPoolAccounts,
    getPersonaAccount, listLaneAccounts, withPassword, resolvePoolCredentials, personaSkipHint,
  };
}

export type LanePoolFixture<Lane extends string, Persona extends string> = ReturnType<typeof createLanePoolFixture<Lane, Persona>>;
