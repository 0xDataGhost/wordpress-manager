import assert from "node:assert/strict";
import { test } from "node:test";
import type { Request } from "express";
import { readIdempotencyKeyHeader } from "./idempotency-header";

function reqWith(value: string | undefined): Request {
  return { header: (name: string) => (name === "Idempotency-Key" ? value : undefined) } as unknown as Request;
}

test("readIdempotencyKeyHeader returns a well-formed UUID header", () => {
  const key = "0b0e8f6a-1111-4222-8333-444455556666";
  assert.equal(readIdempotencyKeyHeader(reqWith(key)), key);
});

test("readIdempotencyKeyHeader ignores a missing or malformed header", () => {
  assert.equal(readIdempotencyKeyHeader(reqWith(undefined)), undefined);
  assert.equal(readIdempotencyKeyHeader(reqWith("")), undefined);
  assert.equal(readIdempotencyKeyHeader(reqWith("not-a-uuid")), undefined);
  assert.equal(readIdempotencyKeyHeader(reqWith("123")), undefined);
});
