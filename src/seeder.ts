/**
 * Seeder / pruner contract. A new app supplies only its collection list and a baseline document
 * factory; plan building, `+sandbox@` safety guards, CLI parsing and the `recursiveDelete` reset live
 * here. Firebase is reached through the structural `AdminDbLike`, so this module imports no SDK.
 */

/** Same `+<tag>sandbox@` rule every sandbox alias must satisfy. */
const SANDBOX_EMAIL = /\+(?:[a-z0-9-]+-)?sandbox@/i;
export const isSandboxEmail = (email: string): boolean => SANDBOX_EMAIL.test(email.trim());

export interface SeedAccount {
  readonly lane: string;
  readonly slot: string;
  readonly email: string;
  readonly orgId: string | null;
}

/** Throws unless EVERY account is a `+sandbox@` alias: nothing is written before this passes. */
export function assertSandboxEmails(accounts: readonly { readonly email: string }[]): void {
  const bad = accounts.filter((a) => !isSandboxEmail(a.email));
  if (bad.length > 0) {
    throw new Error(`Refusing to seed non-sandbox email(s): ${bad.map((a) => a.email).join(", ")}. Every address must contain "+sandbox@".`);
  }
}

export interface SeedArgs<Lane extends string> {
  readonly commit: boolean;
  readonly reset: boolean;
  readonly lanes: readonly Lane[];
}

/** `--lane=<lane|all>` (default: `defaultLane`), `--commit`, `--dry-run`, `--reset`. */
export function parseSeedArgs<Lane extends string>(argv: readonly string[], lanes: readonly Lane[], defaultLane: Lane = lanes[0]): SeedArgs<Lane> {
  const laneArg = argv.find((a) => a.startsWith("--lane="))?.slice("--lane=".length) ?? defaultLane;
  if (laneArg !== "all" && !(lanes as readonly string[]).includes(laneArg)) {
    throw new Error(`Unknown --lane=${laneArg}. Use ${lanes.join("|")}|all.`);
  }
  const commit = argv.includes("--commit");
  if (commit && argv.includes("--dry-run")) throw new Error("--commit and --dry-run are mutually exclusive.");
  return { commit, reset: argv.includes("--reset"), lanes: laneArg === "all" ? lanes : [laneArg as Lane] };
}

/** One document to write: `<collection>/<id>`. */
export interface SeedDocument {
  readonly collection: string;
  readonly id: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface PlannedAccount<A extends SeedAccount, Ctx> {
  readonly account: A;
  /** App-defined context (persona kind, deterministic fake rows, ...). */
  readonly context: Ctx;
}

/** What a new app implements. */
export interface SeederContract<A extends SeedAccount, Ctx> {
  readonly lanes: readonly string[];
  listAccounts(lane: string): readonly A[];
  /** Builds the app-specific context for one account (e.g. deterministic fake clients). */
  planContext(account: A): Ctx;
  /** Top-level collections whose documents carry `tenantField`. They are wiped on `--reset`. */
  readonly collections: readonly string[];
  readonly tenantField: string;
  /** Collection whose document id is the tenant id (recursively deleted on reset). */
  readonly tenantRootCollection: string;
  /** Baseline documents for one account; uid comes from the auth provider. */
  baselineDocFactory(planned: PlannedAccount<A, Ctx>, uid: string): readonly SeedDocument[];
}

/** Pure plan: who gets created. Guards every email before returning. */
export function buildSeedPlan<A extends SeedAccount, Ctx>(contract: SeederContract<A, Ctx>, lanes: readonly string[]): PlannedAccount<A, Ctx>[] {
  const plan = lanes.flatMap((lane) => contract.listAccounts(lane).map((account) => ({ account, context: contract.planContext(account) })));
  assertSandboxEmails(plan.map((p) => p.account));
  return plan;
}

/** Minimal structural view of firebase-admin Firestore: enough for reset + baseline writes. */
export interface AdminDbLike {
  collection(name: string): {
    doc(id: string): unknown;
    where(field: string, op: "==", value: unknown): { get(): Promise<{ docs: readonly { ref: unknown }[] }> };
  };
  bulkWriter(): { delete(ref: unknown): unknown; close(): Promise<unknown> };
  recursiveDelete(ref: unknown): Promise<unknown>;
  /** Used by `applyBaseline`; kept optional so a prune-only caller need not provide it. */
  setDocument?(collection: string, id: string, data: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** Wipes one tenant: top-level docs carrying the tenant field, then `adminDb.recursiveDelete()` of the root doc. */
export async function resetTenant(db: AdminDbLike, contract: Pick<SeederContract<SeedAccount, unknown>, "collections" | "tenantField" | "tenantRootCollection">, orgId: string, requiredPrefix = "org_e2e"): Promise<void> {
  if (!orgId.startsWith(requiredPrefix)) {
    throw new Error(`Refusing to reset "${orgId}": sandbox tenant ids must start with "${requiredPrefix}".`);
  }
  for (const name of contract.collections) {
    const snap = await db.collection(name).where(contract.tenantField, "==", orgId).get();
    const writer = db.bulkWriter();
    snap.docs.forEach((d) => void writer.delete(d.ref));
    await writer.close();
  }
  await db.recursiveDelete(db.collection(contract.tenantRootCollection).doc(orgId));
}

/** Writes the baseline documents for one account via `db.setDocument` (merge semantics). */
export async function applyBaseline<A extends SeedAccount, Ctx>(db: AdminDbLike, contract: SeederContract<A, Ctx>, planned: PlannedAccount<A, Ctx>, uid: string): Promise<number> {
  if (!db.setDocument) throw new Error("applyBaseline needs AdminDbLike.setDocument.");
  const docs = contract.baselineDocFactory(planned, uid);
  for (const d of docs) await db.setDocument(d.collection, d.id, d.data);
  return docs.length;
}
