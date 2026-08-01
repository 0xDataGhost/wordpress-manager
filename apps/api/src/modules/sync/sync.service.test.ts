import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test, type TestContext } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { env } from "../../config/env";
import { db } from "../../db";
import { storeConnections } from "../../db/schema/store-connections";
import type { StoreConnectionRow } from "../../db/schema/store-connections";
import { stores } from "../../db/schema/stores";
import { syncJobs } from "../../db/schema/sync-jobs";
import { users } from "../../db/schema/users";
import { SyncPageLimitExceededError } from "../../lib/errors";
import type { WpRequestResult } from "../connections/wp-client";
import { pullEntity, runFullSync, type EntityConfig } from "./sync.service";

const fakeConnection = {} as StoreConnectionRow;

test("an over-cap first page fails before the entity upsert is called", async () => {
  let upsertCalls = 0;
  let requestCalls = 0;
  const config: EntityConfig = {
    entity: "product",
    route: "sync/products",
    itemSchema: z.object({ wpProductId: z.number().int().positive() }),
    upsert: async (_storeId, items) => {
      upsertCalls += 1;
      return { total: items.length, created: items.length, updated: 0 };
    },
  };
  const request = async (): Promise<WpRequestResult> => {
    requestCalls += 1;
    return {
      ok: true,
      code: 200,
      data: {
        items: [{ wpProductId: 1 }],
        page: 1,
        totalPages: env.SYNC_MAX_PAGES + 1,
      },
      message: "",
    };
  };

  await assert.rejects(
    pullEntity(fakeConnection, randomUUID(), config, request),
    (err: unknown) => {
      assert.ok(err instanceof SyncPageLimitExceededError);
      assert.equal(err.statusCode, 503);
      assert.equal(err.code, "SYNC_PAGE_LIMIT_EXCEEDED");
      assert.deepEqual(err.details, {
        entity: "product",
        reportedTotalPages: env.SYNC_MAX_PAGES + 1,
        configuredLimit: env.SYNC_MAX_PAGES,
      });
      return true;
    },
  );
  assert.equal(requestCalls, 1, "only the first connector page is fetched");
  assert.equal(upsertCalls, 0, "the over-cap entity must not be upserted");
});

// DB integration: an earlier entity may already have committed before a later
// entity reports over the cap. The full job must preserve those prior counts,
// fail overall, skip the later entity's upsert, and leave lastSyncAt unchanged.
let dbReady = false;
let userId = "";
let storeId = "";
const previousLastSyncAt = new Date("2026-07-31T12:00:00.000Z");

before(async () => {
  try {
    await db.execute(sql`select 1`);
    dbReady = true;
  } catch {
    return;
  }

  const [user] = await db
    .insert(users)
    .values({
      email: `sync_limit_${randomUUID()}@example.test`,
      passwordHash: "x",
      fullName: "Sync Limit Test",
    })
    .returning({ id: users.id });
  userId = user!.id;

  const [store] = await db
    .insert(stores)
    .values({
      name: "Sync Limit Store",
      slug: `sync-limit-${randomUUID()}`,
      ownerUserId: userId,
    })
    .returning({ id: stores.id });
  storeId = store!.id;

  await db.insert(storeConnections).values({
    storeId,
    status: "connected",
    siteUrl: "https://sync-limit.example.test",
    lastSyncAt: previousLastSyncAt,
  });
});

after(async () => {
  if (!dbReady) return;
  await db.delete(stores).where(eq(stores.id, storeId));
  await db.delete(users).where(eq(users.id, userId));
});

test("full sync fails with prior-entity counts preserved and lastSyncAt unchanged", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");

  const pulledEntities: string[] = [];
  const pull: typeof pullEntity = async (
    _connection,
    actualStoreId,
    config,
  ) => {
    assert.equal(
      actualStoreId,
      storeId,
      "tenant scope must stay on the job store",
    );
    pulledEntities.push(config.entity);
    if (config.entity === "customer") {
      return { total: 7, created: 5, updated: 2 };
    }
    throw new SyncPageLimitExceededError({
      entity: config.entity,
      reportedTotalPages: env.SYNC_MAX_PAGES + 1,
      configuredLimit: env.SYNC_MAX_PAGES,
    });
  };

  await assert.rejects(
    runFullSync(storeId, "dashboard", { pullEntity: pull }),
    (err: unknown) =>
      err instanceof SyncPageLimitExceededError &&
      err.code === "SYNC_PAGE_LIMIT_EXCEEDED",
  );

  assert.deepEqual(
    pulledEntities,
    ["customer", "product"],
    "customer completed, product failed before upsert, and order was not attempted",
  );

  const [job] = await db
    .select()
    .from(syncJobs)
    .where(and(eq(syncJobs.storeId, storeId), eq(syncJobs.entityType, "all")))
    .limit(1);
  assert.ok(job);
  assert.equal(job.status, "failed");
  assert.equal(job.total, 7);
  assert.equal(job.createdCount, 5);
  assert.equal(job.updatedCount, 2);
  assert.equal(job.error, "Sync exceeds the configured page limit.");
  assert.ok(job.finishedAt, "failed job must have a completion timestamp");

  const [connection] = await db
    .select({ lastSyncAt: storeConnections.lastSyncAt })
    .from(storeConnections)
    .where(eq(storeConnections.storeId, storeId))
    .limit(1);
  assert.equal(
    connection?.lastSyncAt?.toISOString(),
    previousLastSyncAt.toISOString(),
  );
});
