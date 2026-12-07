import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseManifest } from "../src/manifest.mjs";
import { assertSandboxEmails, isSandboxEmail } from "../src/seeder.ts";
import { createLanePoolFixture } from "../src/lanes.ts";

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
});
