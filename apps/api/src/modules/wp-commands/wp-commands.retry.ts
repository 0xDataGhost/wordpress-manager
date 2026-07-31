import { env } from "../../config/env";
import type { WpRequestResult } from "../connections/wp-client";

/**
 * Retry policy for outbound SaaS -> WordPress commands (F-P1-16).
 *
 * A command outcome is classified into exactly one kind so the executor knows
 * whether an AUTOMATIC retry is safe. Only genuinely transient failures are
 * retried; validation/auth/signature/permission/capability/malformed failures
 * and compare-and-set conflicts are NEVER retried automatically (an operator can
 * still retry a failed command by hand from the Command Center).
 */
export type CommandOutcomeKind =
  | "success"
  | "conflict" // compare-and-set 409 — surfaced, never auto-retried
  | "transient" // network/timeout/overload — safe to retry with backoff
  | "permanent"; // validation/auth/permission/capability/malformed — do not retry

/**
 * HTTP statuses that indicate a temporary, safe-to-retry condition. 409 is
 * deliberately absent — it is a compare-and-set conflict, resolved by a fresh
 * edit, not by blindly resending the same command.
 */
export const TRANSIENT_HTTP_STATUSES: ReadonlySet<number> = new Set([
  408, // Request Timeout
  429, // Too Many Requests
  502, // Bad Gateway
  503, // Service Unavailable
  504, // Gateway Timeout
]);

/** True when an HTTP status should trigger an automatic retry. */
export function isTransientHttpStatus(code: number): boolean {
  return TRANSIENT_HTTP_STATUSES.has(code);
}

/**
 * Classifies a normalized connector result. `wpRequest` reports transport/network
 * failures and timeouts as `code: 0` (the fetch threw) — those are transient.
 */
export function classifyResult(result: WpRequestResult): CommandOutcomeKind {
  if (result.ok) return "success";
  if (result.code === 409) return "conflict";
  // code 0 == fetch threw (DNS/connection refused/timeout/abort) — transient.
  if (result.code === 0) return "transient";
  if (isTransientHttpStatus(result.code)) return "transient";
  return "permanent";
}

/**
 * A thrown error (e.g. the connector-encryption key is missing, or the store is
 * not connected) is a configuration/availability problem an automatic retry
 * cannot fix — classify as permanent so the sweeper does not spin on it. The
 * operator fixes the config and retries manually.
 */
export function classifyThrownError(_err: unknown): CommandOutcomeKind {
  return "permanent";
}

/** True only for the one kind that is safe to retry automatically. */
export function isRetryable(kind: CommandOutcomeKind): boolean {
  return kind === "transient";
}

/** The attempt count at which a command is marked `dead` (no more auto-retry). */
export const MAX_ATTEMPTS = (): number => env.WP_COMMAND_MAX_ATTEMPTS;

/**
 * Whether a transient failure at `attempts` (the attempt number that just
 * failed, >= 1) should be scheduled for another automatic try. Enforces the
 * maximum-attempt ceiling so retries can never loop forever.
 */
export function shouldScheduleRetry(
  kind: CommandOutcomeKind,
  attempts: number,
): boolean {
  return isRetryable(kind) && attempts < MAX_ATTEMPTS();
}

/**
 * The un-jittered exponential backoff for a given attempt, capped at the
 * configured maximum: min(MAX, BASE * 2^(attempts-1)). Bounded — never grows
 * without limit.
 */
export function backoffBaseMs(attempts: number): number {
  const exp = env.WP_COMMAND_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1);
  return Math.min(env.WP_COMMAND_RETRY_MAX_MS, exp);
}

/**
 * The actual delay before the next automatic attempt: the capped exponential
 * backoff plus symmetric jitter of ±(ratio) to avoid thundering-herd retries.
 * `rng` is injectable so the bounds are deterministically testable.
 */
export function computeRetryDelayMs(
  attempts: number,
  rng: () => number = Math.random,
): number {
  const base = backoffBaseMs(attempts);
  const jitter = base * env.WP_COMMAND_RETRY_JITTER_RATIO;
  const delta = (rng() * 2 - 1) * jitter;
  return Math.max(0, Math.round(base + delta));
}
