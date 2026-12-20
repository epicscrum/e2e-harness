import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const UNSAFE_SHELL_CHARS = /["&|;<>^%$`\r\n]/;
const DEFAULT_VERIFICATION_PATH = "/verify-email";
const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_INTERVAL_MS = 5_000;
const CLI_TIMEOUT_MS = 20_000;
const MAX_MESSAGES = 3;

export interface QaEmailConfig {
  readonly aliasLocal: string;
  readonly domain: string;
  readonly labelQuery: string;
}

export interface QaEmailMatch {
  readonly verificationUrl: string | null;
  readonly otpCode: string | null;
  readonly rawText: string;
}

export interface WaitForQaEmailOptions {
  readonly labelQuery: string;
  readonly recipient: string;
  readonly verificationPathPattern?: string;
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
}

function assertSafeNonEmpty(value: string | undefined, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing required QA email config field: ${fieldName}`);
  }
  const trimmed = value.trim();
  if (UNSAFE_SHELL_CHARS.test(trimmed)) {
    throw new Error(
      `Invalid characters in QA email field '${fieldName}': quotes and shell metacharacters are not allowed.`
    );
  }
  return trimmed;
}

function slugifyTag(value: string, fieldName: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (!cleaned) {
    throw new Error(`QA email field '${fieldName}' must contain at least one alphanumeric character.`);
  }
  return cleaned;
}

/**
 * Validates and loads QA email configuration from environment variables:
 * - `E2E_QA_EMAIL_ALIAS`
 * - `E2E_QA_EMAIL_DOMAIN`
 * - `E2E_QA_GMAIL_LABEL`
 */
export function loadQaEmailConfig(
  env: Record<string, string | undefined> = process.env
): QaEmailConfig {
  const aliasLocal = assertSafeNonEmpty(env.E2E_QA_EMAIL_ALIAS, "E2E_QA_EMAIL_ALIAS");
  const domain = assertSafeNonEmpty(env.E2E_QA_EMAIL_DOMAIN, "E2E_QA_EMAIL_DOMAIN");
  const labelQuery = assertSafeNonEmpty(env.E2E_QA_GMAIL_LABEL, "E2E_QA_GMAIL_LABEL");

  if (aliasLocal.includes("@") || /\s/.test(aliasLocal)) {
    throw new Error("Invalid E2E_QA_EMAIL_ALIAS: provide only the local part before '@'.");
  }
  if (!/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(domain)) {
    throw new Error(`Invalid E2E_QA_EMAIL_DOMAIN: '${domain}' is not a valid domain name.`);
  }

  return { aliasLocal, domain, labelQuery };
}

/**
 * Builds a deterministic plus-addressed QA sign-up email address.
 */
export function buildQaSignupEmail(input: {
  aliasLocal: string;
  domain: string;
  runId: string;
  persona?: string;
}): string {
  const aliasLocal = assertSafeNonEmpty(input.aliasLocal, "aliasLocal");
  const domain = assertSafeNonEmpty(input.domain, "domain");
  const runIdRaw = assertSafeNonEmpty(input.runId, "runId");

  if (aliasLocal.includes("@") || /\s/.test(aliasLocal)) {
    throw new Error("Invalid 'aliasLocal': provide only the local part before '@'.");
  }
  if (!/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(domain)) {
    throw new Error(`Invalid 'domain': '${domain}' is not a valid domain name.`);
  }

  const runSlug = slugifyTag(runIdRaw, "runId");
  const personaSlug = input.persona?.trim() ? slugifyTag(input.persona, "persona") : null;
  const tag = personaSlug ? `${personaSlug}-${runSlug}` : runSlug;

  return `${aliasLocal}+${tag}@${domain}`;
}

function stripTrailingUrlPunctuation(url: string): string {
  return url.replace(/[.,;:!?]+$/, "");
}

/**
 * Extracts a verification link and/or 6-digit OTP code from plain-text email output.
 * Prefers a 6-digit code adjacent to verification keywords before falling back to any
 * standalone 6-digit code outside of URLs.
 */
export function extractVerificationArtifacts(
  text: string,
  verificationPathPattern: string = DEFAULT_VERIFICATION_PATH
): QaEmailMatch {
  const rawText = typeof text === "string" ? text : "";
  const urlMatches = rawText.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];

  let verificationUrl: string | null = null;
  for (const candidate of urlMatches) {
    const cleaned = stripTrailingUrlPunctuation(candidate);
    if (cleaned.includes(verificationPathPattern)) {
      verificationUrl = cleaned;
      break;
    }
  }

  const textWithoutUrls = rawText.replace(/https?:\/\/[^\s<>"')\]]+/gi, " ");
  const contextualOtp = textWithoutUrls.match(
    /(?:verification\s+code|one[-\s]?time\s+(?:code|password|pin)|security\s+code|passcode|\botp\b|\bcode\b|\bpin\b|\bverify\b)[^0-9]{0,24}\b(\d{6})\b/i
  );
  const standaloneOtp = textWithoutUrls.match(/\b(\d{6})\b/);
  const otpCode = contextualOtp?.[1] ?? standaloneOtp?.[1] ?? null;

  return { verificationUrl, otpCode, rawText };
}

async function readGmailMessages(query: string): Promise<string> {
  if (process.platform === "win32") {
    const { stdout } = await execFileAsync(
      "cmd.exe",
      ["/d", "/s", "/c", `gmail.cmd readonly read "${query}" --max ${MAX_MESSAGES}`],
      { timeout: CLI_TIMEOUT_MS, windowsVerbatimArguments: true }
    );
    return stdout;
  }

  const { stdout } = await execFileAsync(
    "gmail",
    ["readonly", "read", query, "--max", String(MAX_MESSAGES)],
    { timeout: CLI_TIMEOUT_MS }
  );
  return stdout;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls the runner's local `gmail` CLI scoped to the configured QA label and exact
 * recipient until a verification URL or 6-digit OTP code is extracted, or times out.
 */
export async function waitForQaVerificationEmail(
  options: WaitForQaEmailOptions
): Promise<QaEmailMatch> {
  const labelQuery = assertSafeNonEmpty(options.labelQuery, "labelQuery");
  const recipient = assertSafeNonEmpty(options.recipient, "recipient");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    throw new Error(`Invalid 'recipient' email address: '${recipient}'.`);
  }

  const verificationPathPattern = options.verificationPathPattern ?? DEFAULT_VERIFICATION_PATH;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const query = `${labelQuery} to:${recipient}`;
  const deadline = Date.now() + timeoutMs;

  let lastError: string | null = null;

  while (Date.now() <= deadline) {
    try {
      const stdout = await readGmailMessages(query);
      const match = extractVerificationArtifacts(stdout, verificationPathPattern);
      if (match.verificationUrl || match.otpCode) {
        return match;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    await sleep(Math.min(intervalMs, remainingMs));
  }

  const errorSuffix = lastError ? ` Last CLI error: ${lastError}` : "";
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for verification email matching '${query}'.${errorSuffix}`
  );
}
