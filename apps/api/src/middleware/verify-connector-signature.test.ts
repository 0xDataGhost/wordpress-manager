import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyConnectorSignature } from "./verify-connector-signature";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  signMessage,
} from "../lib/connector-signature";

/**
 * Contract for verifyConnectorSignature (P0.2). It provides a BOUNDED FRESHNESS
 * window over the connector's HMAC, NOT strict single-use replay prevention: the
 * same valid request re-sent inside the window is still accepted (duplicate side
 * effects are the idempotency layer's job).
 */

const SECRET = "wpc_0123456789abcdef_secretpart";
const nowSec = () => Math.floor(Date.now() / 1000);

interface FakeOpts {
  rawBody?: Buffer;
  body?: unknown;
  sig?: string;
  ts?: string;
  hasConnector?: boolean;
  key?: string;
}
function makeReq(o: FakeOpts) {
  const headers: Record<string, string> = {};
  if (o.sig !== undefined) headers[SIGNATURE_HEADER.toLowerCase()] = o.sig;
  if (o.ts !== undefined) headers[TIMESTAMP_HEADER.toLowerCase()] = o.ts;
  return {
    rawBody: o.rawBody,
    body: o.body,
    connector:
      o.hasConnector === false
        ? undefined
        : { storeId: "s", connectionId: "c", key: o.key ?? SECRET },
    header(name: string) {
      return headers[name.toLowerCase()];
    },
  } as never;
}
function run(req: unknown): { err?: unknown } {
  const out: { err?: unknown } = {};
  verifyConnectorSignature(
    req as never,
    {} as never,
    (err?: unknown) => {
      out.err = err;
    },
  );
  return out;
}

test("valid signature within window is accepted", () => {
  const raw = Buffer.from(JSON.stringify({ hello: "world" }), "utf8");
  const ts = String(nowSec());
  const sig = signMessage(ts, raw.toString("utf8"), SECRET);
  assert.equal(run(makeReq({ rawBody: raw, sig, ts })).err, undefined);
});

test("same signed request re-sent inside the window stays valid", () => {
  const raw = Buffer.from("[]", "utf8");
  const ts = String(nowSec());
  const sig = signMessage(ts, "[]", SECRET);
  assert.equal(run(makeReq({ rawBody: raw, sig, ts })).err, undefined);
  assert.equal(run(makeReq({ rawBody: raw, sig, ts })).err, undefined);
});

test("empty JSON body verifies over its exact bytes", () => {
  const raw = Buffer.from("{}", "utf8");
  const ts = String(nowSec());
  const sig = signMessage(ts, "{}", SECRET);
  assert.equal(run(makeReq({ rawBody: raw, body: {}, sig, ts })).err, undefined);
});

test("verifies raw bytes, not JSON.stringify(req.body) (unicode + key order)", () => {
  const rawStr = '{"z":1,"a":"café"}';
  const raw = Buffer.from(rawStr, "utf8");
  const ts = String(nowSec());
  const sig = signMessage(ts, rawStr, SECRET);
  // Parsed body re-orders keys; JSON.stringify(body) would differ byte-wise.
  const { err } = run(makeReq({ rawBody: raw, body: { a: "café", z: 1 }, sig, ts }));
  assert.equal(err, undefined);
});

test("stale timestamp (older than 300s) is rejected", () => {
  const raw = Buffer.from("{}", "utf8");
  const ts = String(nowSec() - 400);
  const sig = signMessage(ts, "{}", SECRET);
  assert.ok(run(makeReq({ rawBody: raw, sig, ts })).err);
});

test("future timestamp beyond tolerance is rejected", () => {
  const raw = Buffer.from("{}", "utf8");
  const ts = String(nowSec() + 400);
  const sig = signMessage(ts, "{}", SECRET);
  assert.ok(run(makeReq({ rawBody: raw, sig, ts })).err);
});

test("tampered raw body is rejected", () => {
  const ts = String(nowSec());
  const sig = signMessage(ts, "{}", SECRET); // signed over "{}"
  const raw = Buffer.from('{"tampered":true}', "utf8");
  assert.ok(run(makeReq({ rawBody: raw, sig, ts })).err);
});

test("missing signature or timestamp headers are rejected", () => {
  const raw = Buffer.from("{}", "utf8");
  assert.ok(run(makeReq({ rawBody: raw, ts: String(nowSec()) })).err);
  assert.ok(run(makeReq({ rawBody: raw, sig: "x" })).err);
});

test("missing rawBody is rejected (no re-serialization fallback)", () => {
  const ts = String(nowSec());
  const sig = signMessage(ts, "{}", SECRET);
  assert.ok(run(makeReq({ rawBody: undefined, body: {}, sig, ts })).err);
});

test("missing connector context is rejected", () => {
  const raw = Buffer.from("{}", "utf8");
  const ts = String(nowSec());
  const sig = signMessage(ts, "{}", SECRET);
  assert.ok(run(makeReq({ rawBody: raw, sig, ts, hasConnector: false })).err);
});
