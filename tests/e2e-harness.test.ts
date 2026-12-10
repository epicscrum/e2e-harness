import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseManifest } from "../src/manifest.mjs";
import { assertSandboxEmails, isSandboxEmail } from "../src/seeder.ts";
import { createLanePoolFixture } from "../src/lanes.ts";
import { checkBranchModel } from "../src/branch-guard.mjs";
import { checkLocalFirebaseEnv, filterPassesByFlag } from "../src/preflight.mjs";

describe("@epicscrum/e2e-harness", () => {
  it("validates templates/e2e.domains.example.json with parseManifest", () => {
    const raw = JSON.parse(
      readFileSync(resolve(process.cwd(), "templates/e2e.domains.example.json"), "utf8")
    );
    const parsed = parseManifest(raw);
    expect(parsed.domainRules.length).toBeGreaterThan(0);
  });

  it("enforces +sandbox@ email safety guard", () => {
    expect(isSandboxEmail("qa+lane1-sandbox@example.com")).toBe(true);
    expect(isSandboxEmail("real-user@example.com")).toBe(false);
    expect(() => assertSandboxEmails([{ email: "real-user@example.com" }])).toThrow();
  });

  it("maps lane pool indices deterministically", () => {
    const fixture = createLanePoolFixture({
      lanes: { local: 2, ci_gate: 4 },
      personas: { admin: "none", member: "primary-pool" },
      mailbox: { local: "qa", domain: "example.com" },
    });
    expect(fixture.resolveLane("local")).toBe("local");
  });

  it("enforces lowercase main and optional staging branch in checkBranchModel", () => {
    const bad = checkBranchModel(["refs/heads/Main", "refs/heads/develop"]);
    expect(bad.ok).toBe(false);
    expect(bad.errors.some((e) => e.includes("Uppercase branch 'Main'"))).toBe(true);

    const missingStaging = checkBranchModel(["refs/heads/main", "refs/heads/develop"], {
      requireStaging: true,
    });
    expect(missingStaging.ok).toBe(false);
    expect(missingStaging.errors.some((e) => e.includes("staging"))).toBe(true);

    const valid = checkBranchModel(
      ["refs/heads/main", "refs/remotes/origin/develop", "refs/remotes/origin/staging"],
      { requireStaging: true }
    );
    expect(valid.ok).toBe(true);
    expect(valid.errors).toEqual([]);
  });

  it("filters passes with filterPassesByFlag and throws when nothing matches", () => {
    const passes = [
      { name: "readonly", args: [], env: { E2E_WORKERS: "4" } },
      { name: "mutation-1", args: [], env: { E2E_WORKERS: "2" } },
      { name: "serial-email", args: [], env: { E2E_WORKERS: "1" } },
    ];
    expect(filterPassesByFlag(passes, "readonly,serial").map((p) => p.name)).toEqual([
      "readonly",
      "serial-email",
    ]);
    expect(() => filterPassesByFlag(passes, "nonexistent")).toThrow(/matched 0 passes/);
  });

  it("warns in checkLocalFirebaseEnv only when local and unconfigured", () => {
    expect(checkLocalFirebaseEnv({ env: { CI: "true" }, cwd: "/nonexistent" })).toBeNull();
    expect(
      checkLocalFirebaseEnv({
        env: { NEXT_PUBLIC_FIREBASE_API_KEY: "test-key" },
        cwd: "/nonexistent",
      })
    ).toBeNull();
    expect(checkLocalFirebaseEnv({ env: {}, cwd: "/nonexistent" })).toContain(
      "NEXT_PUBLIC_FIREBASE_API_KEY is unset"
    );
  });
});
