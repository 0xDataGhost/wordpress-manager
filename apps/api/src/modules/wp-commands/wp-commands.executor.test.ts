import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test, type TestContext } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../db";
import { stores } from "../../db/schema/stores";
import { users } from "../../db/schema/users";
import {
  wpCommands,
  type NewWpCommandRow,
  type WpCommandRow,
} from "../../db/schema/wp-commands";
import { env } from "../../config/env";
import { claimCommand, findRecoverableCommands } from "./wp-commands.executor";

// ── DB-integration tests (skip cleanly when no database is reachable) ────────
// These prove the recovery MECHANICS deterministically without a live connector:
// the atomic claim, concurrency safety, stale recovery, the sweeper query, and
// the refund guards. The full transient-failure -> auto-retry -> success path is
// proven end-to-end by the WooCommerce E2E harness (E2E-17).

let dbReady = false;
let storeId = "";
let userId = "";

before(async () => {
  try {
    await db.execute(sql`select 1`);
    dbReady = true;
  } catch {
    dbReady = false;
    return;
  }
  const [user] = await db
    .insert(users)
    .values({
      email: `wpcmd_${randomUUID()}@example.test`,
      passwordHash: "x",
      fullName: "WP Cmd Test",
    })
    .returning();
  userId = user!.id;
  const [store] = await db
    .insert(stores)
    .values({
      name: "WP Cmd Store",
      slug: `wpcmd-${randomUUID()}`,
      ownerUserId: userId,
    })
    .returning();
  storeId = store!.id;
});

after(async () => {
  if (!dbReady) return;
  await db.delete(wpCommands).where(eq(wpCommands.storeId, storeId));
  await db.delete(stores).where(eq(stores.id, storeId));
  await db.delete(users).where(eq(users.id, userId));
});

/** Inserts one wp_commands row with sensible defaults; returns the row. */
async function insertCmd(
  overrides: Partial<NewWpCommandRow> = {},
): Promise<WpCommandRow> {
  const [row] = await db
    .insert(wpCommands)
    .values({
      storeId,
      idempotencyKey: randomUUID(),
      domain: "order",
      action: "add_note",
      status: "pending",
      ...overrides,
    })
    .returning();
  return row!;
}

async function statusOf(id: string): Promise<WpCommandRow> {
  const [row] = await db
    .select()
    .from(wpCommands)
    .where(eq(wpCommands.id, id))
    .limit(1);
  return row!;
}

test("claimCommand atomically claims a pending command exactly once", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const cmd = await insertCmd();
  const first = await claimCommand(cmd.id);
  assert.ok(first, "first claim should win");
  assert.equal(first!.status, "sending");
  assert.equal(first!.attempts, 1);
  // A second claim of the now-in-flight command must not succeed.
  const second = await claimCommand(cmd.id);
  assert.equal(
    second,
    null,
    "a fresh in-flight command must not be re-claimed",
  );
});

test("two concurrent claims never both execute the same command", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const cmd = await insertCmd();
  const [a, b] = await Promise.all([
    claimCommand(cmd.id),
    claimCommand(cmd.id),
  ]);
  const winners = [a, b].filter(Boolean);
  assert.equal(winners.length, 1, "exactly one claim may win the race");
});

test("claiming a failed row (retry) increments attempts and clears next_attempt_at", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const cmd = await insertCmd({
    status: "failed",
    attempts: 2,
    nextAttemptAt: new Date(Date.now() - 1000),
  });
  const claimed = await claimCommand(cmd.id);
  assert.ok(claimed);
  assert.equal(claimed!.status, "sending");
  assert.equal(claimed!.attempts, 3);
  assert.equal(claimed!.nextAttemptAt, null);
});

test("terminal commands (succeeded / conflict / dead) are never auto-claimed", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  for (const status of ["succeeded", "conflict", "dead"] as const) {
    const cmd = await insertCmd({ status });
    assert.equal(
      await claimCommand(cmd.id),
      null,
      `${status} must not be auto-claimed (no replay of resolved commands)`,
    );
  }
});

test("a stale in-flight command is recovered; a fresh one is protected", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const stale = await insertCmd({
    status: "sending",
    attempts: 1,
    updatedAt: new Date(Date.now() - env.WP_COMMAND_STALE_SENDING_MS - 60_000),
  });
  const claimedStale = await claimCommand(stale.id);
  assert.ok(
    claimedStale,
    "a crashed (stale) in-flight command must be recovered",
  );
  assert.equal(claimedStale!.attempts, 2);

  const fresh = await insertCmd({ status: "sending", attempts: 1 });
  assert.equal(
    await claimCommand(fresh.id),
    null,
    "a still-in-flight command must not be double-executed",
  );
});

test("the attempt ceiling stops auto-retry; manual retry can still override", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const cmd = await insertCmd({
    status: "failed",
    attempts: env.WP_COMMAND_MAX_ATTEMPTS,
    nextAttemptAt: new Date(Date.now() - 1000),
  });
  assert.equal(
    await claimCommand(cmd.id),
    null,
    "a command at the attempt ceiling must not auto-retry (no infinite loop)",
  );
  // A dead command is manually retryable (operator override ignores the ceiling).
  const dead = await insertCmd({
    status: "dead",
    attempts: env.WP_COMMAND_MAX_ATTEMPTS,
  });
  const manual = await claimCommand(dead.id, {
    allowStatuses: ["failed", "dead"],
    allowStaleSending: false,
    enforceMaxAttempts: false,
  });
  assert.ok(manual, "manual retry may override the ceiling");
  assert.equal(manual!.status, "sending");
});

test("the sweeper finds due retries and stale in-flight, never resolved/maxed rows", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const due = await insertCmd({
    status: "failed",
    attempts: 1,
    nextAttemptAt: new Date(Date.now() - 5_000),
  });
  const future = await insertCmd({
    status: "failed",
    attempts: 1,
    nextAttemptAt: new Date(Date.now() + 3_600_000),
  });
  const stale = await insertCmd({
    status: "sending",
    attempts: 1,
    updatedAt: new Date(Date.now() - env.WP_COMMAND_STALE_SENDING_MS - 60_000),
  });
  const succeeded = await insertCmd({ status: "succeeded" });
  const dead = await insertCmd({
    status: "dead",
    attempts: env.WP_COMMAND_MAX_ATTEMPTS,
  });
  const maxed = await insertCmd({
    status: "failed",
    attempts: env.WP_COMMAND_MAX_ATTEMPTS,
    nextAttemptAt: new Date(Date.now() - 5_000),
  });

  const ids = new Set((await findRecoverableCommands(1000)).map((r) => r.id));
  assert.ok(ids.has(due.id), "a due retry must be swept");
  assert.ok(ids.has(stale.id), "a stale in-flight command must be swept");
  assert.ok(!ids.has(future.id), "a not-yet-due retry must NOT be swept");
  assert.ok(!ids.has(succeeded.id), "a succeeded command must never be swept");
  assert.ok(!ids.has(dead.id), "a dead command must never be swept");
  assert.ok(!ids.has(maxed.id), "a maxed-out command must never be swept");
});

// ── refund money-safety guards (unchanged by moving execution to the worker) ──

test("refund in-flight unique index blocks a second concurrent refund per order", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const wpOrderId = Math.floor(Math.random() * 1_000_000) + 1;
  await insertCmd({
    action: "create_refund",
    targetWpId: wpOrderId,
    status: "pending",
    payload: { amount: "10.00" },
  });
  // A DIFFERENT idempotency key (so the idempotency index is not what fires) —
  // the partial refund-in-flight unique index must reject the second submit.
  // Drizzle wraps the driver error, so the constraint name is on the cause chain.
  await assert.rejects(
    insertCmd({
      action: "create_refund",
      targetWpId: wpOrderId,
      status: "pending",
      payload: { amount: "10.00" },
    }),
    (err: unknown) => {
      const e = err as { message?: string; cause?: { message?: string } };
      const text = `${e?.message ?? ""} ${e?.cause?.message ?? ""}`;
      return /wp_commands_refund_in_flight_unique|duplicate key/i.test(text);
    },
    "a second in-flight refund for the same order must be rejected",
  );
});

test("refund amount round-trips as a string (Postgres numeric-safe, no JS float)", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const wpOrderId = Math.floor(Math.random() * 1_000_000) + 1;
  const cmd = await insertCmd({
    action: "create_refund",
    targetWpId: wpOrderId,
    payload: { amount: "19.99", currency: "USD" },
  });
  const row = await statusOf(cmd.id);
  const payload = row.payload as { amount: unknown };
  assert.equal(typeof payload.amount, "string");
  assert.equal(payload.amount, "19.99");
});

test("same idempotency key never creates a second refund command (retry-safe)", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const key = randomUUID();
  const wpOrderId = Math.floor(Math.random() * 1_000_000) + 1;
  const values = {
    storeId,
    idempotencyKey: key,
    domain: "order" as const,
    action: "create_refund",
    targetWpId: wpOrderId,
    status: "failed" as const,
    payload: { amount: "5.00" },
  };
  const [first] = await db
    .insert(wpCommands)
    .values(values)
    .onConflictDoNothing({
      target: [wpCommands.storeId, wpCommands.idempotencyKey],
    })
    .returning();
  const [second] = await db
    .insert(wpCommands)
    .values(values)
    .onConflictDoNothing({
      target: [wpCommands.storeId, wpCommands.idempotencyKey],
    })
    .returning();
  assert.ok(first, "first insert creates the command");
  assert.equal(second, undefined, "a retry with the same key inserts nothing");
  const rows = await db
    .select()
    .from(wpCommands)
    .where(
      and(eq(wpCommands.storeId, storeId), eq(wpCommands.idempotencyKey, key)),
    );
  assert.equal(rows.length, 1, "exactly one refund command exists for the key");
});
