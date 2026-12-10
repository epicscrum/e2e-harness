<!-- Paste into AGENTS.md (Orchestrator/Auditor). -->
## 4-Branch Promotion & E2E Tiers
- **Branch pipeline:** `feature/*` -> (squash) -> `develop` -> (`--no-ff` merge commit) -> `staging` -> (`--no-ff` merge commit) -> `main` (lowercase `main` only).
- **Hotfixes:** branch `hotfix/*` from `main`, PR into `main`, then back-merge `main` -> `staging` and `develop`.

| Tier | Command | Who runs it |
|------|---------|-------------|
| 1 changed | `npm run test:e2e:changed` | Builder, in a background shell, before handoff |
| 2 gate | `staging-deploy-and-gate.yml` (`--tier=gate --require-tags=@gate`) | CI, on push to `staging` |
| 3 full | `e2e-tier3-preprod.yml` (`--tier=full`, optional `--pass=`) | CI, on release PRs into `main` |

Builder rules: at most **2** fix-and-retest cycles using `--last-failed`; Playwright
`trace: "retain-on-failure"`; never run Tier 2/3 locally. Auditor: reject a handoff whose Tier 1
run was skipped, whose failures were retried more than twice, or whose gate check ran 0 tests.
