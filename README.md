# @epicscrum/e2e-harness

Fast, collision-free Playwright E2E for Next.js + Firebase apps: a 3-tier spec selector, a Pools + Lanes
sandbox harness, and reusable GitHub Actions gates. The package has **no app-specific imports**. Every
app mapping lives in your own `e2e.domains.json`.

| Tier | What runs | Where |
|------|-----------|-------|
| 1 `changed` | specs for the domains the diff touches | the Builder, locally |
| 2 `gate` | Tier 1 + route sweep + critical specs (skips `@email` unless an email domain changed; escalates to Tier 3 when shared core changed) | CI, on every push to the integration branch |
| 3 `full` | everything | CI, on release PRs into `main` |
| `auto` | `full` on develop/main/master, `gate` elsewhere | |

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
   `origin/main`, else full), `--files=a,b`, `--dry-run`, `--no-escalate`, `--no-parallel-sweep`.
   A Tier 1 diff that maps to no spec runs nothing (empty-domain guard).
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
7. **Add CI.** Call the reusable workflows (Node 24 action majors, `fetch-depth: 0`, `~/.cache/ms-playwright` cache):
   ```yaml
   jobs:
     gate:
       uses: <owner>/<repo>/.github/workflows/reusable-e2e-tier2-gate.yml@main
       with: { staging_url: "https://staging.example.com", version_endpoint: /api/version, node_version: "24", workers: 4 }
       secrets: { E2E_POOL_PASSWORD: "${{ secrets.E2E_POOL_PASSWORD }}" }
   ```
   `reusable-e2e-tier3-preprod.yml` takes the same inputs and also waits until the version endpoint
   reports the release SHA (fails closed). Require its `e2e-tier3-preprod` check on `main`.
8. **Paste the governance snippets** from `templates/CLAUDE.tier1-snippet.md` and
   `templates/AGENTS.tier1-snippet.md` (Tier 1 Option B: background `test:e2e:changed`, `--last-failed`,
   max 2 retry cycles, `retain-on-failure` traces).

## Verify

`npx tsc --noEmit -p packages/epicscrum-e2e-harness/tsconfig.json` and your unit tests. Add a test that
loads `e2e.domains.json` through `parseManifest` and checks each `specs` fragment matches a real spec.

## Published Tarball Contents

The published `@epicscrum/e2e-harness` npm package ships compiled `dist/` and `templates/` (not `src/`). Consumer decoupling tests should scan `dist/` and `templates/`.
