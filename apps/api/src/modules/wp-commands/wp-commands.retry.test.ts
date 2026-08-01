import assert from "node:assert/strict";
import { test } from "node:test";
import { env } from "../../config/env";
import type { WpRequestResult } from "../connections/wp-client";
import {
  backoffBaseMs,
  classifyResult,
  computeRetryDelayMs,
  isTransientHttpStatus,
  shouldScheduleRetry,
  TRANSIENT_HTTP_STATUSES,
} from "./wp-commands.retry";
import { enqueueWpCommand } from "../../queue/wp-command.queue";

function result(partial: Partial<WpRequestResult>): WpRequestResult {
  return { ok: false, code: 0, data: null, message: "", ...partial };
}

// ── classification ─────────────────────────────────────────────────────────

test("classifyResult: a successful response is success", () => {
  assert.equal(classifyResult(result({ ok: true, code: 200 })), "success");
});

test("classifyResult: 409 is a conflict, never transient/permanent", () => {
  assert.equal(classifyResult(result({ code: 409 })), "conflict");
});

test("classifyResult: transport/timeout (code 0) is transient", () => {
  assert.equal(classifyResult(result({ code: 0 })), "transient");
});

test("classifyResult: 408/429/502/503/504 are transient", () => {
  for (const code of [408, 429, 502, 503, 504]) {
    assert.equal(classifyResult(result({ code })), "transient", `code ${code}`);
  }
});

test("classifyResult: validation/auth/permission/not-found/500 are permanent", () => {
  // 401/403 = auth/signature/permission, 400/422 = validation/malformed,
  // 404 = unsupported route/capability, 500 = generic error (not safe to retry).
  for (const code of [400, 401, 403, 404, 405, 422, 500]) {
    const kind = classifyResult(result({ code }));
    assert.equal(kind, "permanent", `code ${code} -> ${kind}`);
  }
});

test("isTransientHttpStatus matches exactly the documented transient set", () => {
  for (const code of [408, 429, 502, 503, 504]) {
    assert.ok(isTransientHttpStatus(code), `${code} should be transient`);
  }
  for (const code of [200, 400, 401, 403, 404, 409, 422, 500, 501]) {
    assert.ok(!isTransientHttpStatus(code), `${code} should NOT be transient`);
  }
  assert.equal(TRANSIENT_HTTP_STATUSES.size, 5);
});

// ── max-attempt enforcement ──────────────────────────────────────────────────

test("shouldScheduleRetry: only transient failures under the attempt ceiling retry", () => {
  const max = env.WP_COMMAND_MAX_ATTEMPTS;
  assert.equal(shouldScheduleRetry("transient", 1), true);
  assert.equal(shouldScheduleRetry("transient", max - 1), true);
  // At and beyond the ceiling, no more automatic retries (no infinite loop).
  assert.equal(shouldScheduleRetry("transient", max), false);
  assert.equal(shouldScheduleRetry("transient", max + 5), false);
  // Non-transient kinds never auto-retry, regardless of attempt count.
  assert.equal(shouldScheduleRetry("permanent", 1), false);
  assert.equal(shouldScheduleRetry("conflict", 1), false);
  assert.equal(shouldScheduleRetry("success", 1), false);
});

// ── bounded backoff ──────────────────────────────────────────────────────────

test("backoffBaseMs grows exponentially and is capped at the configured max", () => {
  const base = env.WP_COMMAND_RETRY_BASE_MS;
  const cap = env.WP_COMMAND_RETRY_MAX_MS;
  assert.equal(backoffBaseMs(1), Math.min(cap, base));
  assert.equal(backoffBaseMs(2), Math.min(cap, base * 2));
  assert.equal(backoffBaseMs(3), Math.min(cap, base * 4));
  // Non-decreasing, and never exceeds the cap even for a huge attempt count.
  let prev = 0;
  for (let a = 1; a <= 40; a++) {
    const v = backoffBaseMs(a);
    assert.ok(v >= prev, "backoff must be non-decreasing");
    assert.ok(v <= cap, "backoff must never exceed the cap");
    prev = v;
  }
  assert.equal(backoffBaseMs(40), cap);
});

test("computeRetryDelayMs stays within the jitter band, never negative", () => {
  const jitter = env.WP_COMMAND_RETRY_JITTER_RATIO;
  for (const attempts of [1, 2, 3, 5, 10]) {
    const b = backoffBaseMs(attempts);
    const lo = Math.round(b * (1 - jitter));
    const hi = Math.round(b * (1 + jitter));
    // rng extremes map to the band edges; midpoint maps to the base.
    assert.equal(
      computeRetryDelayMs(attempts, () => 0),
      Math.max(0, lo),
    );
    assert.equal(
      computeRetryDelayMs(attempts, () => 1),
      hi,
    );
    assert.equal(
      computeRetryDelayMs(attempts, () => 0.5),
      b,
    );
    // A sweep of rng values must always land inside [lo, hi] and be >= 0.
    for (const r of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const d = computeRetryDelayMs(attempts, () => r);
      assert.ok(d >= 0, "delay must never be negative");
      assert.ok(
        d >= lo - 1 && d <= hi + 1,
        `delay ${d} outside [${lo}, ${hi}]`,
      );
    }
  }
});

// ── queue payload is a minimal, secret-free identifier ───────────────────────

test("enqueued job data is exactly { commandId } — no secrets/payload/keys", async () => {
  const calls: Array<{ name: string; data: unknown; opts: unknown }> = [];
  const fakeQueue = {
    add: async (name: string, data: never, opts: never) => {
      calls.push({ name, data, opts });
      return undefined;
    },
  };
  await enqueueWpCommand("cmd-123", 2, { delayMs: 4000 }, fakeQueue);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]!.data, { commandId: "cmd-123" });
  assert.deepEqual(Object.keys(calls[0]!.data as object), ["commandId"]);
  assert.deepEqual(calls[0]!.opts, { jobId: "cmd-123-2", delay: 4000 });
});

test("enqueue omits delay when none is given (immediate) and keys jobId by attempt", async () => {
  const calls: Array<{ opts: { jobId: string; delay?: number } }> = [];
  const fakeQueue = {
    add: async (
      _n: string,
      _d: never,
      opts: { jobId: string; delay?: number },
    ) => {
      calls.push({ opts });
      return undefined;
    },
  };
  await enqueueWpCommand("cmd-9", 0, {}, fakeQueue);
  assert.equal(calls[0]!.opts.jobId, "cmd-9-0");
  assert.equal(calls[0]!.opts.delay, undefined);
});
