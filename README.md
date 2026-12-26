# @epicscrum/e2e-harness

Fast, collision-free Playwright E2E for Next.js + Firebase apps: a 3-tier spec selector, a Pools + Lanes
sandbox harness, and reusable GitHub Actions gates. The package has **no app-specific imports**. Every
app mapping lives in your own `e2e.domains.json`.

| Tier | What runs | Where |
|------|-----------|-------|
| 1 `changed` | specs for the domains the diff touches | the Builder, locally |
| 2 `gate` | Tier 1 + route sweep + critical specs (skips `@email` unless an email domain changed; escalates to Tier 3 when shared core changed) | CI, on push to `staging` |
| 3 `full` | everything (supports `--pass=` batching) | CI, on release PRs into `main` |
| `auto` | `full` on staging/main/master, `gate` elsewhere | |

## Install

Pin the exact version — this package does not follow strict semver yet, so range installs can pull
in breaking changes silently:

```sh
npm install -D --save-exact @epicscrum/e2e-harness
```

## Subpath exports

| Export | Purpose |
|--------|---------|
| `@epicscrum/e2e-harness` | Core 3-tier selector (`.`) |
| `@epicscrum/e2e-harness/manifest` | `e2e.domains.json` parsing/validation (Zod) |
| `@epicscrum/e2e-harness/lanes` | `createLanePoolFixture` — Pools + Lanes sandbox fixture |
| `@epicscrum/e2e-harness/faker` | `createDeterministicFaker` — reproducible seed data |
| `@epicscrum/e2e-harness/run-guard` | `createRunGuard` — Playwright `globalSetup` port/lane guard |
| `@epicscrum/e2e-harness/seeder` | `SeederContract`, `parseSeedArgs`, `buildSeedPlan`, `resetTenant` |
| `@epicscrum/e2e-harness/branch-guard` | 4-branch model enforcement, used by the `e2e-branch-guard` CLI |
| `@epicscrum/e2e-harness/preflight` | Non-vacuous gate checks (`--require-tags`) |
| `@epicscrum/e2e-harness/gmail-inbox` | QA sign-up email helper (real verification link / OTP) |

## CLI bins

| Bin | Purpose |
|-----|---------|
| `e2e-select` | Tier selector runner (`--tier=changed\|gate\|full\|auto`, see Quickstart step 3) |
| `e2e-branch-guard` | Enforces the 4-branch model (`--require-staging`, lowercase `main`/`develop`/`staging`) |

## Build

The package builds with a single `tsconfig.build.json` (ESM-only output — no CJS/dual-format build).
`npm run typecheck` uses the separate `tsconfig.json` for editor/CI type checking without emitting.

For guidance on choosing and wiring E2E packages like this one into a broader app, see the
[EpicScrum package selection guide](https://github.com/epicscrum/EpicScrum/blob/main/docs/package-selection-guide.md).

## Quickstart (new app)

1. **Copy the package** into `packages/epicscrum-e2e-harness/` (or add it as a workspace dependency).
   Peer dependencies: `zod >= 3.25`, `@faker-js/faker >= 9`, `@playwright/test`.
2. **Write the manifest.** Copy `templates/e2e.domains.example.json` to `./e2e.domains.json` and map your
   app: `domainRules` (changed-file regex -> spec fragments), `sharedCore`, `criticalSpecs`,
   `emailDomains`, `personaTracks`, `lanePoolSizes`. It is validated with Zod; a bad regex or a
   duplicate domain fails with a readable message.
3. **Wire the scripts** in `package.json`:
   ```json
   "test:e2e:changed": "node packages/epicscrum-e2e-harness/src/cli.mjs --tier=changed",
   "test:e2e:gate": "node packages/epicscrum-e2e-harness/src/cli.mjs --tier=gate",
   "test:e2e:full": "node packages/epicscrum-e2e-harness/src/cli.mjs --tier=full"
   ```
   Flags: `--tier=changed|gate|full|auto`, `--base=<sha>` (all-zero/unknown SHA falls back to
   `origin/main`, else full), `--files=a,b`, `--pass=a,b`, `--require-tags=@gate`, `--dry-run`, `--no-escalate`, `--no-parallel-sweep`.
   A Tier 1 diff that maps to no spec runs nothing (empty-domain guard). `--require-tags` fails non-zero if any required tag matches 0 Playwright tests (prevents vacuous gates).
4. **Create the lane pools** in a helper file:
   ```ts
   import { createLanePoolFixture } from "@epicscrum/e2e-harness/lanes";
   export const lanes = createLanePoolFixture({
     lanes: { local: 2, ci_gate: 4, ci_full: 4 },
     personas: { admin: "none", member: "primary-pool" },
     mailbox: { local: "you", domain: "example.com" },  // plus-addressed +...sandbox@ aliases
   });
   ```
   Key on `testInfo.parallelIndex`, never `workerIndex`. Set `E2E_POOL_PASSWORD` for the shared password.
5. **Guard the port** in Playwright `globalSetup`:
   `createRunGuard({ lockPrefix: "my-app-e2e", resolveLane: lanes.resolveLane })` from
   `@epicscrum/e2e-harness/run-guard`. Your config publishes `E2E_RESOLVED_PORT`.
6. **Seed the sandboxes.** Implement `SeederContract` (`@epicscrum/e2e-harness/seeder`): your collection
   list, `tenantField`, `tenantRootCollection` and a `baselineDocFactory`. The harness supplies
   `parseSeedArgs`, `buildSeedPlan`, the `+sandbox@` guard and `resetTenant` (which calls
   `adminDb.recursiveDelete()` and refuses tenant ids outside the `org_e2e` prefix). Use
   `createDeterministicFaker(seedKey)` from `@epicscrum/e2e-harness/faker` for reproducible ZA data.
7. **Add CI (4-branch model: `feature/*` -> `develop` -> `staging` -> `main`).**
   Copy the workflow templates from `templates/workflows/` (`ci-4branch.yml`, `staging-deploy-and-gate.yml`, `e2e-tier3-preprod.yml`), or run `e2e-branch-guard --require-staging` in CI to enforce lowercase `main`, `develop`, and `staging`.
   Squash-merge `feature/*` into `develop`, and use `--no-ff` merge commits between `develop` -> `staging` -> `main`. Hotfixes branch `hotfix/*` from `main` and back-merge to `staging` and `develop`.
8. **Paste the governance snippets** from `templates/CLAUDE.tier1-snippet.md` and
   `templates/AGENTS.tier1-snippet.md` (Tier 1 Option B: background `test:e2e:changed`, `--last-failed`,
   max 2 retry cycles, `retain-on-failure` traces).

## Verify

`npx tsc --noEmit -p packages/epicscrum-e2e-harness/tsconfig.json` and your unit tests. Add a test that
loads `e2e.domains.json` through `parseManifest` and checks each `specs` fragment matches a real spec.

## QA Sign-Up Email Helper (`@epicscrum/e2e-harness/gmail-inbox`)

For E2E flows that require reading a real verification link or 6-digit OTP sent to a dedicated QA
label, import from `@epicscrum/e2e-harness/gmail-inbox`:

```ts
import {
  buildQaSignupEmail,
  extractVerificationArtifacts,
  loadQaEmailConfig,
  waitForQaVerificationEmail,
} from "@epicscrum/e2e-harness/gmail-inbox";

const config = loadQaEmailConfig(); // E2E_QA_EMAIL_ALIAS, E2E_QA_EMAIL_DOMAIN, E2E_QA_GMAIL_LABEL
const recipient = buildQaSignupEmail({
  aliasLocal: config.aliasLocal,
  domain: config.domain,
  runId: process.env.E2E_RUN_ID ?? String(Date.now()),
  persona: "new-member",
});

const { verificationUrl, otpCode } = await waitForQaVerificationEmail({
  labelQuery: config.labelQuery,
  recipient,
  verificationPathPattern: "/verify-email",
  timeoutMs: 90_000,
  intervalMs: 5_000,
});
```

- **Local config only:** Copy `templates/e2e-qa-email.config.example.json` to a gitignored local
  file (or keep values in environment variables / a private scratchpad). Never commit real domains,
  email addresses, Gmail labels, or credentials to a public repo.
- **No bundled credentials:** Invokes the runner's local `gmail` CLI (`readonly read` scoped to
  `<labelQuery> to:<recipient>` with `--max 3` and plain-text output).
- **Windows support:** Automatically runs `gmail.cmd` via `cmd.exe` on `win32`, with strict input
  validation rejecting quotes and shell metacharacters.

## Published Tarball Contents

The published `@epicscrum/e2e-harness` npm package ships compiled `dist/` and `templates/` (not `src/`). Consumer decoupling tests should scan `dist/` and `templates/`.
