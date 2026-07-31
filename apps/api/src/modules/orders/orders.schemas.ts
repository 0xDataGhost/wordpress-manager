import { z } from "zod";
import { ORDER_STATUSES } from "../../db/schema/orders";
import { isMoneyString, parseMoneyToCents } from "../../lib/money";

const statusField = z.enum(ORDER_STATUSES);

/**
 * Query for GET /orders (search + status filter + date range + pagination).
 *
 * `search` matches the order number or — when a customer is linked — the
 * customer name/email/phone. `dateFrom`/`dateTo` filter on the order date
 * (placed-at, falling back to created-at) as inclusive YYYY-MM-DD bounds.
 */
export const listOrdersQuerySchema = z
  .object({
    search: z.string().trim().max(200).optional(),
    status: statusField.optional(),
    // Inclusive date bounds (YYYY-MM-DD). dateTo covers the whole day.
    dateFrom: z.coerce.date().optional(),
    dateTo: z.coerce.date().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine(
    (data) =>
      !data.dateFrom || !data.dateTo || data.dateFrom.getTime() <= data.dateTo.getTime(),
    { message: "dateFrom must be on or before dateTo", path: ["dateFrom"] },
  );

/** Route params carrying an order id. */
export const orderParamsSchema = z.object({
  id: z.string().uuid(),
});

/**
 * Body for PATCH /orders/:id/notes. `internalNotes` may be cleared with an empty
 * string or null. Trimmed and length-capped; notes are dashboard-only and never
 * pushed back to WooCommerce.
 */
export const updateOrderNotesSchema = z.object({
  internalNotes: z.string().trim().max(5000).nullish(),
});

/**
 * Body for PUT /orders/:id/status — a WooCommerce status transition (Phase 27).
 * The transition executes in WordPress through the command outbox; the mirror
 * row updates from the connector's response.
 */
export const updateOrderStatusSchema = z.object({
  status: statusField,
});

/** Body for POST /orders/:id/wp-notes — a WooCommerce order note (Phase 27). */
export const addOrderWpNoteSchema = z.object({
  note: z.string().trim().min(1).max(2000),
  // True = customer-facing note (WooCommerce may email it); false = private.
  customerNote: z.boolean().default(false),
  // F-P1-19: a stable, client-generated key so a re-submit of the SAME note
  // (after a transient 503 that is auto-recovering) reuses the command row
  // instead of adding the note twice. Optional (older clients still work).
  idempotencyKey: z.string().uuid().optional(),
});

/**
 * Body for POST /orders/:id/refunds (Phase 27, money-sensitive).
 * `refundPayment` moves real money at the gateway and additionally requires the
 * orders.refund_payment permission (checked in the controller — it depends on
 * the body). Amount is validated here for shape and again server-side (SaaS and
 * connector) against the remaining refundable amount.
 */
export const createOrderRefundSchema = z.object({
  // Money-safety (F-P1-18): the amount is an EXACT decimal STRING (≤2 dp), never
  // a JS number — so it never passes through floating-point. Validated for shape
  // here and again server-side (in integer cents) against the remaining amount.
  amount: z.string().refine((s) => {
    // Guard parseMoneyToCents behind the shape check so it never throws mid-parse.
    if (!isMoneyString(s)) return false;
    const cents = parseMoneyToCents(s);
    return cents > 0 && cents <= 9_999_999_999;
  }, "Amount must be a positive decimal (up to 2 places) of at most 99999999.99"),
  reason: z.string().trim().max(500).optional(),
  refundPayment: z.boolean().default(false),
  restockItems: z.boolean().default(false),
  // Money-safety (Phase 32) + F-P1-19: a stable, client-generated key that
  // survives retries of the SAME logical refund (a re-submitted request after a
  // timeout/dropped response). The connector keys its WooCommerce refund on this
  // before any gateway call, so a retry finds the existing refund instead of
  // moving money twice. Now **required** (SA6-03) so a client can never omit it
  // and fall back to a fresh-UUID that would let a duplicate resubmit through.
  idempotencyKey: z.string().uuid(),
});

export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
export type OrderParams = z.infer<typeof orderParamsSchema>;
export type UpdateOrderNotesInput = z.infer<typeof updateOrderNotesSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
export type AddOrderWpNoteInput = z.infer<typeof addOrderWpNoteSchema>;
export type CreateOrderRefundInput = z.infer<typeof createOrderRefundSchema>;
