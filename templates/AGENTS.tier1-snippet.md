<!-- Paste into AGENTS.md (Orchestrator/Auditor). -->
## E2E tiers
| Tier | Command | Who runs it |
|------|---------|-------------|
| 1 changed | `npm run test:e2e:changed` | Builder, in a background shell, before handoff |
| 2 gate | `reusable-e2e-tier2-gate.yml` | CI, on every push to the integration branch |
| 3 full | `reusable-e2e-tier3-preprod.yml` | CI, on release PRs into `main` |

Builder rules: at most **2** fix-and-retest cycles using `--last-failed`; Playwright
`trace: "retain-on-failure"`; never run Tier 2/3 locally. Auditor: reject a handoff whose Tier 1
run was skipped or whose failures were retried more than twice.
