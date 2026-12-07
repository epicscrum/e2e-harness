/**
 * `e2e.domains.json` manifest: the ONLY place app-specific E2E mappings live.
 * Regexes are stored as `{ pattern, flags }` so the file stays plain JSON; `parseManifest`
 * validates it with Zod and returns the same shape with real RegExp objects.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";

const regexFields = { pattern: z.string().min(1), flags: z.string().regex(/^[dgimsuvy]*$/).optional() };

/** Adds an issue when `pattern`/`flags` do not compile. */
function checkRegex(value, ctx) {
  try {
    new RegExp(value.pattern, value.flags);
  } catch (err) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `invalid regular expression: ${err instanceof Error ? err.message : String(err)}` });
  }
}

const regexSource = z.object(regexFields).strict().superRefine(checkRegex);

const specPath = z.string().min(1).refine((p) => !p.includes("\\"), "use forward slashes");
const nonEmpty = (schema) => z.array(schema).min(1);

const domainRule = z
  .object({ domain: z.string().min(1).regex(/^\S+$/, "no whitespace"), ...regexFields, specs: nonEmpty(specPath) })
  .strict()
  .superRefine(checkRegex);

export const ManifestSchema = z
  .object({
    version: z.literal(1),
    appName: z.string().min(1),
    e2eRoot: z.string().endsWith("/"),
    appSourceRoot: z.string().endsWith("/"),
    testSourceRoot: z.string().endsWith("/"),
    playwrightConfig: z.string().min(1),
    stagingBaseUrl: z.string().url().optional(),
    /** Route fetched to warm a cold remote server before Tier 3. */
    prewarmPath: z.string().startsWith("/").default("/"),
    sweepSpec: specPath,
    criticalSpecs: z.array(specPath),
    emailTag: z.string().startsWith("@"),
    emailDomains: z.array(z.string().min(1)),
    lanePoolSizes: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), z.number().int().positive()),
    infraPattern: regexSource,
    sharedCore: z.array(regexSource),
    personaTracks: z.array(z.object({ id: z.string().min(1), sweepSpec: specPath }).strict()),
    domainRules: nonEmpty(domainRule),
  })
  .strict()
  .superRefine((m, ctx) => {
    const domains = m.domainRules.map((r) => r.domain);
    const dup = domains.find((d, i) => domains.indexOf(d) !== i);
    if (dup) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["domainRules"], message: `duplicate domain "${dup}"` });
    for (const d of m.emailDomains) {
      if (!domains.includes(d)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["emailDomains"], message: `unknown domain "${d}"` });
    }
  });

const toRegExp = (r) => new RegExp(r.pattern, r.flags);

/** Validates raw JSON and compiles every regex. Throws a readable error on any violation. */
export function parseManifest(raw) {
  const parsed = ManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`Invalid e2e.domains.json:\n  ${issues.join("\n  ")}`);
  }
  const m = parsed.data;
  return {
    ...m,
    infra: toRegExp(m.infraPattern),
    sharedCoreRules: m.sharedCore.map(toRegExp),
    rules: m.domainRules.map((r) => ({ domain: r.domain, re: toRegExp(r), specs: r.specs })),
  };
}

export function loadManifest(file = "e2e.domains.json") {
  return parseManifest(JSON.parse(readFileSync(file, "utf8")));
}
