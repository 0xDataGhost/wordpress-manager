import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeRequestFingerprint,
  type FingerprintInput,
} from "./request-fingerprint";

function base(overrides: Partial<FingerprintInput> = {}): FingerprintInput {
  return {
    storeId: "store-1",
    domain: "order",
    action: "add_note",
    targetWpId: 42,
    expectedVersion: null,
    method: "POST",
    path: "orders/42/notes",
    payload: { note: "hello", customerNote: false },
    ...overrides,
  };
}

test("fingerprint is stable regardless of payload property ORDER (not JSON.stringify)", () => {
  const a = computeRequestFingerprint(
    base({ payload: { note: "hi", customerNote: true, extra: { a: 1, b: 2 } } }),
  );
  const b = computeRequestFingerprint(
    base({ payload: { extra: { b: 2, a: 1 }, customerNote: true, note: "hi" } }),
  );
  assert.equal(a, b);
});

test("fingerprint is a 64-char hex SHA-256", () => {
  assert.match(computeRequestFingerprint(base()), /^[0-9a-f]{64}$/);
});

test("a different business payload yields a different fingerprint", () => {
  assert.notEqual(
    computeRequestFingerprint(base({ payload: { note: "A", customerNote: false } })),
    computeRequestFingerprint(base({ payload: { note: "B", customerNote: false } })),
  );
});

test("scope fields (store/domain/action/target/version/method/path) all affect it", () => {
  const ref = computeRequestFingerprint(base());
  assert.notEqual(ref, computeRequestFingerprint(base({ storeId: "store-2" })));
  assert.notEqual(ref, computeRequestFingerprint(base({ domain: "coupon" })));
  assert.notEqual(ref, computeRequestFingerprint(base({ action: "update" })));
  assert.notEqual(ref, computeRequestFingerprint(base({ targetWpId: 43 })));
  assert.notEqual(ref, computeRequestFingerprint(base({ expectedVersion: "2026" })));
  assert.notEqual(ref, computeRequestFingerprint(base({ method: "PUT" })));
  assert.notEqual(ref, computeRequestFingerprint(base({ path: "orders/42/other" })));
});

test("identical inputs are stable across calls (deterministic)", () => {
  assert.equal(computeRequestFingerprint(base()), computeRequestFingerprint(base()));
});
