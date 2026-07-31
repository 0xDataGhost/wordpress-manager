import { createHash } from "node:crypto";
import stableStringify from "fast-json-stable-stringify";

/**
 * The canonical, non-volatile identity of a SaaS -> WordPress request (F-P1-19).
 * Deliberately EXCLUDES the idempotency key, the generated command id,
 * timestamps, connector secrets, and signatures — only the business intent.
 */
export interface FingerprintInput {
  /** Authenticated store scope (never client-supplied). */
  storeId: string;
  domain: string;
  action: string;
  targetWpId: number | null;
  expectedVersion: string | null;
  method: string;
  path: string;
  /** The normalized business payload sent to the connector. */
  payload: unknown;
}

/**
 * Deterministic SHA-256 fingerprint of a request's business intent. Uses
 * `fast-json-stable-stringify` (recursively key-sorted) rather than
 * `JSON.stringify`, so property order can never change the fingerprint. The
 * result is compared to detect idempotency-key REUSE for a DIFFERENT request; it
 * is stored only for that comparison and is never exposed by serializers or logs.
 */
export function computeRequestFingerprint(input: FingerprintInput): string {
  const canonical = stableStringify({
    storeId: input.storeId,
    domain: input.domain,
    action: input.action,
    targetWpId: input.targetWpId ?? null,
    expectedVersion: input.expectedVersion ?? null,
    method: input.method,
    path: input.path,
    payload: input.payload ?? null,
  });
  return createHash("sha256").update(canonical).digest("hex");
}
