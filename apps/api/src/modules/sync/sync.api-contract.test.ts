import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { SyncPageLimitExceededError } from "../../lib/errors";
import { errorHandler } from "../../middleware/error-handler";

test("POST /sync/products returns the sanitized oversized-sync API contract", async (t) => {
  const app = express();
  app.post("/sync/products", (_req, _res, next) => {
    next(
      new SyncPageLimitExceededError({
        entity: "product",
        reportedTotalPages: 201,
        configuredLimit: 200,
      }),
    );
  });
  app.use(errorHandler);

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  );

  const address = server.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(
    `http://127.0.0.1:${address.port}/sync/products`,
    { method: "POST" },
  );
  const body = (await response.json()) as {
    success: boolean;
    error: {
      code: string;
      message: string;
      details: Record<string, unknown>;
    };
  };

  assert.equal(response.status, 503);
  assert.deepEqual(body, {
    success: false,
    error: {
      code: "SYNC_PAGE_LIMIT_EXCEEDED",
      message: "Sync exceeds the configured page limit.",
      details: {
        entity: "product",
        reportedTotalPages: 201,
        configuredLimit: 200,
      },
    },
  });
  assert.deepEqual(Object.keys(body.error.details).sort(), [
    "configuredLimit",
    "entity",
    "reportedTotalPages",
  ]);
});
