import type { RequestHandler } from "express";
import { UnauthorizedError } from "../lib/errors";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifySignature,
} from "../lib/connector-signature";

/**
 * Max clock skew (seconds) between the signed timestamp and now. Matches the
 * connector plugin's `Saas_Connector_Signature::MAX_TIMESTAMP_SKEW`.
 */
const MAX_TIMESTAMP_SKEW_SECONDS = 300;

/**
 * Verifies the HMAC signature the WordPress connector sends on every request it
 * POSTs to the SaaS: `base64(HMAC-SHA256("{timestamp}.{rawBody}", secret))`,
 * where the shared secret is the connector API key. This is byte-for-byte
 * compatible with the plugin's `Saas_Connector_Signature`.
 *
 * MUST run AFTER `authenticateConnector`, which resolves the presented key and
 * attaches it (request-scoped) to `req.connector.key`. This middleware never
 * re-parses the Authorization header and never handles the raw key beyond the
 * constant-time comparison — the key is not logged or returned anywhere.
 *
 * SECURITY SCOPE: this provides a BOUNDED FRESHNESS window (300s), NOT strict
 * single-use replay prevention. A captured valid request can still be re-sent
 * within the window; preventing duplicate SIDE EFFECTS is the idempotency
 * layer's responsibility (per-command idempotency keys), not this middleware's.
 */
export const verifyConnectorSignature: RequestHandler = (req, _res, next) => {
  const secret = req.connector?.key;
  if (!secret) {
    next(new UnauthorizedError("Connector authentication required"));
    return;
  }

  const signature = req.header(SIGNATURE_HEADER);
  const timestamp = req.header(TIMESTAMP_HEADER);
  if (!signature || !timestamp) {
    next(new UnauthorizedError("Missing request signature"));
    return;
  }

  // Bounded freshness: reject stale (older than the window) AND future (beyond
  // the same tolerance) timestamps.
  const ts = Number(timestamp);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > MAX_TIMESTAMP_SKEW_SECONDS) {
    next(new UnauthorizedError("Request signature has expired"));
    return;
  }

  // Verify over the EXACT bytes the connector signed. No re-serialization
  // fallback: a signed route with no captured raw body is rejected outright,
  // because re-serializing `req.body` would break byte-for-byte parity and
  // create ambiguous behavior.
  if (req.rawBody === undefined) {
    next(new UnauthorizedError("Invalid request signature"));
    return;
  }

  if (!verifySignature(signature, timestamp, req.rawBody.toString("utf8"), secret)) {
    next(new UnauthorizedError("Invalid request signature"));
    return;
  }

  next();
};
