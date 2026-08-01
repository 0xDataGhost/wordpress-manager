import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Cryptographic primitives for password-reset tokens (F-P0-01).
 *
 * A token is a 256-bit random secret embedded in the emailed reset link. It is
 * NEVER stored or logged. Only a keyed HMAC-SHA256 fingerprint is persisted
 * (`password_reset_tokens.token_hash`), looked up with a constant-time compare.
 *
 * The HMAC secret is a DEDICATED key (PASSWORD_RESET_HASH_KEY) — it MUST NOT be
 * any of the JWT, connector, digital-code, or customer-token secrets; reusing a
 * key across purposes is avoided on principle (PROJECT-BRIEF conventions). Like
 * the customer-token module, a missing key THROWS a safe error rather than
 * silently degrading.
 */

const HASH_KEY_ENV = "PASSWORD_RESET_HASH_KEY";
const TOKEN_BYTES = 32; // 256-bit

/** Raised for any password-reset-token failure. Carries only a safe message. */
export class PasswordResetTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasswordResetTokenError";
  }
}

/** Resolves the dedicated HMAC secret. Throws a safe error when missing. */
function getHashKey(): string {
  const raw = process.env[HASH_KEY_ENV];
  if (!raw || raw.trim() === "") {
    throw new PasswordResetTokenError(`${HASH_KEY_ENV} is not configured`);
  }
  return raw;
}

/** True when the reset-token key is present. Never throws — for a boot/use gate. */
export function isPasswordResetConfigured(): boolean {
  try {
    getHashKey();
    return true;
  } catch {
    return false;
  }
}

/** Generates a 256-bit URL-safe random token (the raw secret, never stored). */
export function generateResetToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

/** Keyed HMAC-SHA256 fingerprint of a token (hex). Deterministic, irreversible. */
export function hashResetToken(token: string): string {
  return createHmac("sha256", getHashKey()).update(token, "utf8").digest("hex");
}

/**
 * Unkeyed SHA-256 fingerprint of a token, used ONLY as a rate-limit bucket key
 * (so a single leaked/guessed link is throttled across IPs) — decoupled from the
 * HMAC secret so the limiter never needs it. Never stored; one-way; not the auth
 * hash. Truncated because a Redis key does not need the full digest.
 */
export function resetTokenRateKey(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex").slice(0, 32);
}

/** Constant-time comparison of two hex fingerprints (no timing leak). */
export function resetTokenHashEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
