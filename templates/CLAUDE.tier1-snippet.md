<!-- Paste into CLAUDE.md (Builder). Replace <app> specifics; keep the rules. -->
- **4-branch model:** `feature/*` squash-merges into `develop`; `develop` -> `staging` -> `main` use `--no-ff` merge commits (lowercase `main`).
- **Tier 1 E2E (Option B):** after unit tests, `tsc --noEmit`, lint and build pass, run `npm run test:e2e:changed`
  in a background shell (`E2E_LANE=local`, `E2E_WORKERS=2`). On failure, fix and re-test with
  `npx playwright test --last-failed`. **Hard cap: 2 fix-and-retest cycles**, then escalate to the
  human owner. Traces are `retain-on-failure`; read `test-results/` before guessing.
- `test:e2e:gate` (Tier 2 on `staging`) and `test:e2e:full` (Tier 3 on PR to `main`) stay off-limits locally;
  CI runs them against the staging deployment.
