import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addOrderWpNoteSchema,
  createOrderRefundSchema,
  updateOrderStatusSchema,
} from "./orders.schemas";

test("updateOrderStatusSchema accepts known WooCommerce statuses only", () => {
  assert.equal(
    updateOrderStatusSchema.parse({ status: "completed" }).status,
    "completed",
  );
  assert.equal(
    updateOrderStatusSchema.safeParse({ status: "exploded" }).success,
    false,
  );
  assert.equal(updateOrderStatusSchema.safeParse({}).success, false);
});

test("addOrderWpNoteSchema trims, requires text and defaults customerNote", () => {
  const parsed = addOrderWpNoteSchema.parse({ note: "  تم الشحن  " });
  assert.equal(parsed.note, "تم الشحن");
  assert.equal(parsed.customerNote, false);

  assert.equal(addOrderWpNoteSchema.safeParse({ note: "   " }).success, false);
  assert.equal(
    addOrderWpNoteSchema.parse({ note: "x", customerNote: true }).customerNote,
    true,
  );
});

const KEY = "0b0e8f6a-1111-4222-8333-444455556666";

test("createOrderRefundSchema takes amount as a decimal STRING (no JS float)", () => {
  // Money-safety (F-P1-18): the amount is a decimal string, kept verbatim.
  const parsed = createOrderRefundSchema.parse({ amount: "49.50", idempotencyKey: KEY });
  assert.equal(parsed.amount, "49.50");
  assert.equal(typeof parsed.amount, "string");
  assert.equal(parsed.refundPayment, false);
  assert.equal(parsed.restockItems, false);

  // A JS number is now rejected — amounts must never enter as floats.
  assert.equal(createOrderRefundSchema.safeParse({ amount: 49.5 }).success, false);
  // Zero / negative / >2dp / malformed are rejected.
  assert.equal(createOrderRefundSchema.safeParse({ amount: "0" }).success, false);
  assert.equal(createOrderRefundSchema.safeParse({ amount: "0.00" }).success, false);
  assert.equal(createOrderRefundSchema.safeParse({ amount: "-5" }).success, false);
  assert.equal(createOrderRefundSchema.safeParse({ amount: "10.999" }).success, false);
  assert.equal(createOrderRefundSchema.safeParse({ amount: "abc" }).success, false);
  assert.equal(createOrderRefundSchema.safeParse({}).success, false);
});

test("createOrderRefundSchema keeps the money-movement flag explicit", () => {
  const parsed = createOrderRefundSchema.parse({
    amount: "10.00",
    idempotencyKey: KEY,
    refundPayment: true,
    reason: "منتج معيب",
  });
  assert.equal(parsed.refundPayment, true);
  assert.equal(parsed.reason, "منتج معيب");
});

test("createOrderRefundSchema now REQUIRES a uuid idempotency key (F-P1-19)", () => {
  const parsed = createOrderRefundSchema.parse({ amount: "10.00", idempotencyKey: KEY });
  assert.equal(parsed.idempotencyKey, KEY);
  // A non-uuid key is rejected — the money-safety key must be well-formed.
  assert.equal(
    createOrderRefundSchema.safeParse({ amount: "10.00", idempotencyKey: "nope" })
      .success,
    false,
  );
  // Absent is now REJECTED (was optional; SA6-03 / F-P1-19) — a client can no
  // longer omit the key and fall back to a duplicate-prone fresh UUID.
  assert.equal(
    createOrderRefundSchema.safeParse({ amount: "10.00" }).success,
    false,
  );
});
