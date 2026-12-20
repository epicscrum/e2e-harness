import { describe, expect, it } from "vitest";
import {
  buildQaSignupEmail,
  extractVerificationArtifacts,
  loadQaEmailConfig,
  waitForQaVerificationEmail,
} from "../src/gmail-inbox.ts";

describe("gmail-inbox QA email helper", () => {
  describe("buildQaSignupEmail", () => {
    it("builds plus-addressed emails with and without persona", () => {
      expect(
        buildQaSignupEmail({
          aliasLocal: "qa",
          domain: "example.com",
          runId: "Run_2026-12-20",
        })
      ).toBe("qa+run-2026-12-20@example.com");

      expect(
        buildQaSignupEmail({
          aliasLocal: "qa",
          domain: "example.com",
          runId: "12345",
          persona: "New Member!",
        })
      ).toBe("qa+new-member-12345@example.com");
    });

    it("rejects missing or unsafe config fields", () => {
      expect(() =>
        buildQaSignupEmail({ aliasLocal: "", domain: "example.com", runId: "abc" })
      ).toThrow(/aliasLocal/);
      expect(() =>
        buildQaSignupEmail({ aliasLocal: "qa@bad", domain: "example.com", runId: "abc" })
      ).toThrow(/aliasLocal/);
      expect(() =>
        buildQaSignupEmail({ aliasLocal: "qa", domain: "not-a-domain", runId: "abc" })
      ).toThrow(/domain/);
      expect(() =>
        buildQaSignupEmail({ aliasLocal: "qa", domain: "example.com", runId: "abc&calc" })
      ).toThrow(/shell metacharacters/);
      expect(() =>
        buildQaSignupEmail({ aliasLocal: "qa", domain: "example.com", runId: "   " })
      ).toThrow(/runId/);
    });
  });

  describe("loadQaEmailConfig", () => {
    it("loads valid config from env", () => {
      expect(
        loadQaEmailConfig({
          E2E_QA_EMAIL_ALIAS: "qa",
          E2E_QA_EMAIL_DOMAIN: "example.com",
          E2E_QA_GMAIL_LABEL: "label:qa-signups",
        })
      ).toEqual({
        aliasLocal: "qa",
        domain: "example.com",
        labelQuery: "label:qa-signups",
      });
    });

    it("throws when required env fields are missing or unsafe", () => {
      expect(() => loadQaEmailConfig({})).toThrow(/E2E_QA_EMAIL_ALIAS/);
      expect(() => loadQaEmailConfig({ E2E_QA_EMAIL_ALIAS: "qa" })).toThrow(
        /E2E_QA_EMAIL_DOMAIN/
      );
      expect(() =>
        loadQaEmailConfig({
          E2E_QA_EMAIL_ALIAS: "qa",
          E2E_QA_EMAIL_DOMAIN: "example.com",
        })
      ).toThrow(/E2E_QA_GMAIL_LABEL/);
      expect(() =>
        loadQaEmailConfig({
          E2E_QA_EMAIL_ALIAS: "qa",
          E2E_QA_EMAIL_DOMAIN: "example.com",
          E2E_QA_GMAIL_LABEL: 'label:"bad"',
        })
      ).toThrow(/shell metacharacters/);
    });
  });

  describe("extractVerificationArtifacts", () => {
    it("extracts default verification URL and strips trailing punctuation", () => {
      const body = "Please confirm via https://app.example.com/verify-email?token=abc123.";
      const result = extractVerificationArtifacts(body);
      expect(result.verificationUrl).toBe("https://app.example.com/verify-email?token=abc123");
      expect(result.otpCode).toBeNull();
      expect(result.rawText).toBe(body);
    });

    it("supports custom verificationPathPattern", () => {
      const body =
        "Visit https://app.example.com/home or https://app.example.com/auth/confirm?id=42";
      const result = extractVerificationArtifacts(body, "/auth/confirm");
      expect(result.verificationUrl).toBe("https://app.example.com/auth/confirm?id=42");
    });

    it("prefers contextual 6-digit OTP over unrelated 6-digit numbers", () => {
      const body = "Order #102030 received. Your verification code is 654321. Valid for 10 min.";
      const result = extractVerificationArtifacts(body);
      expect(result.otpCode).toBe("654321");
    });

    it("falls back to standalone 6-digit OTP while ignoring URL numbers", () => {
      const body = "See https://app.example.com/items/998877 and enter 445566 to finish.";
      const result = extractVerificationArtifacts(body);
      expect(result.otpCode).toBe("445566");
    });

    it("extracts both URL and OTP when present together", () => {
      const body =
        "Confirm: https://app.example.com/verify-email?t=xyz\nOne-time code: 112233";
      const result = extractVerificationArtifacts(body);
      expect(result.verificationUrl).toBe("https://app.example.com/verify-email?t=xyz");
      expect(result.otpCode).toBe("112233");
    });
  });

  describe("waitForQaVerificationEmail", () => {
    it("rejects missing or unsafe labelQuery and recipient before invoking CLI", async () => {
      await expect(
        waitForQaVerificationEmail({
          labelQuery: "",
          recipient: "qa+1@example.com",
        })
      ).rejects.toThrow(/labelQuery/);

      await expect(
        waitForQaVerificationEmail({
          labelQuery: "label:qa-signups",
          recipient: "not-an-email",
        })
      ).rejects.toThrow(/recipient/);

      await expect(
        waitForQaVerificationEmail({
          labelQuery: "label:qa-signups | whoami",
          recipient: "qa+1@example.com",
        })
      ).rejects.toThrow(/shell metacharacters/);
    });
  });
});
