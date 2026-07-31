import type { Request } from "express";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reads a client-supplied `Idempotency-Key` request header (F-P1-19), used by
 * body-less mutation endpoints (e.g. product publish) so a re-submit reuses the
 * same command row instead of duplicating the WordPress action. Returns the key
 * only when it is a well-formed UUID; a missing/malformed header returns
 * undefined, so the command falls back to the server's fresh-UUID default.
 */
export function readIdempotencyKeyHeader(req: Request): string | undefined {
  const raw = req.header("Idempotency-Key");
  return raw && UUID_RE.test(raw) ? raw : undefined;
}
