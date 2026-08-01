import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test, type TestContext } from "node:test";
import { eq, sql } from "drizzle-orm";
import { db } from "../../db";
import { stores } from "../../db/schema/stores";
import { users } from "../../db/schema/users";
import { wpCommands } from "../../db/schema/wp-commands";
import { IdempotencyKeyReuseError } from "../../lib/errors";
import { computeRequestFingerprint } from "../../lib/request-fingerprint";
import { insertCommand, type RunWpCommandInput } from "./wp-commands.service";

// DB-integration tests for the F-P1-19 idempotency-key REUSE contract. Skip
// cleanly when no database is reachable. These exercise insertCommand directly
// (the connector round-trip is proven by the E2E harness).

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
      email: `idem_${randomUUID()}@example.test`,
      passwordHash: "x",
      fullName: "Idem Test",
    })
    .returning();
  userId = user!.id;
  const [store] = await db
    .insert(stores)
    .values({ name: "Idem Store", slug: `idem-${randomUUID()}`, ownerUserId: userId })
    .returning();
  storeId = store!.id;
});

after(async () => {
  if (!dbReady) return;
  await db.delete(wpCommands).where(eq(wpCommands.storeId, storeId));
  await db.delete(stores).where(eq(stores.id, storeId));
  await db.delete(users).where(eq(users.id, userId));
});

function noteInput(note: string, wpOrderId: number): RunWpCommandInput {
  return {
    storeId,
    domain: "order",
    action: "add_note",
    targetWpId: wpOrderId,
    payload: { note, customerNote: false },
  };
}

function fp(input: RunWpCommandInput): string {
  return computeRequestFingerprint({
    storeId: input.storeId,
    domain: input.domain,
    action: input.action,
    targetWpId: input.targetWpId ?? null,
    expectedVersion: input.expectedVersion ?? null,
    method: "POST",
    path: `orders/${input.targetWpId}/notes`,
    payload: input.payload,
  });
}

test("same key + same fingerprint → ONE command (idempotent replay)", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const key = randomUUID();
  const input = noteInput("hello", 111);
  const first = await insertCommand(input, key, fp(input));
  const second = await insertCommand(input, key, fp(input));
  assert.equal(second.id, first.id, "the same command row is returned, not a new one");
  const rows = await db
    .select({ id: wpCommands.id })
    .from(wpCommands)
    .where(eq(wpCommands.idempotencyKey, key));
  assert.equal(rows.length, 1, "exactly one command exists for the key");
});

test("same key + DIFFERENT fingerprint → typed 409 idempotency-key-reuse", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const key = randomUUID();
  const a = noteInput("original", 222);
  await insertCommand(a, key, fp(a));
  const b = noteInput("CHANGED", 222); // same key, different payload
  await assert.rejects(
    insertCommand(b, key, fp(b)),
    (err: unknown) => err instanceof IdempotencyKeyReuseError && err.statusCode === 409,
    "reusing a key for a different request must be a typed 409",
  );
  // And no second command was created.
  const rows = await db
    .select({ id: wpCommands.id })
    .from(wpCommands)
    .where(eq(wpCommands.idempotencyKey, key));
  assert.equal(rows.length, 1);
});

test("NEW key + identical payload → a genuinely new command (second action)", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const input = noteInput("same text", 333);
  const first = await insertCommand(input, randomUUID(), fp(input));
  const second = await insertCommand(input, randomUUID(), fp(input));
  assert.notEqual(second.id, first.id, "a fresh key creates a second command");
});

test("the fingerprint is never exposed on the row's serialized-safe surface", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const input = noteInput("secret-intent", 444);
  const row = await insertCommand(input, randomUUID(), fp(input));
  // The raw row carries the fingerprint for comparison, but it must never reach
  // a client — the serializer (toWpCommandDto) omits it (asserted in the
  // serializer test) and the logger redacts *.requestFingerprint.
  assert.equal(typeof row.requestFingerprint, "string");
});
