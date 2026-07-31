import { and, eq, inArray, isNotNull, lt, lte, or, sql } from "drizzle-orm";
import { db } from "../../db";
import {
  wpCommands,
  type WpCommandDomain,
  type WpCommandRow,
  type WpCommandStatus,
} from "../../db/schema/wp-commands";
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from "../../db/schema/audit-logs";
import { ServiceUnavailableError } from "../../lib/errors";
import { logger } from "../../lib/logger";
import { env } from "../../config/env";
import { recordAuditLog } from "../audit-logs/audit-logs.service";
import { createNotification } from "../notifications/notifications.service";
import { getConnectionByStoreId } from "../connections/connections.service";
import type { StoreConnectionRow } from "../../db/schema/store-connections";
import { wpRequest, type WpRequestResult } from "../connections/wp-client";
import { enqueueWpCommand } from "../../queue/wp-command.queue";
import { resolveCommandRoute } from "./wp-commands.routes-map";
import {
  classifyResult,
  computeRetryDelayMs,
  shouldScheduleRetry,
} from "./wp-commands.retry";

/**
 * The low-level command executor shared by the synchronous request path AND the
 * background worker (F-P1-16). It holds the ONE implementation of "run one signed
 * attempt against the connector and persist the outcome", so the worker adds
 * automatic retry/recovery WITHOUT duplicating any business logic. Every attempt
 * still carries the command id (echo suppression), the per-store idempotency key,
 * and the compare-and-set token exactly as before.
 */

/** Echo-suppression / idempotency / compare-and-set headers sent per attempt. */
export const COMMAND_ID_HEADER = "X-Saas-Command-Id";
export const IDEMPOTENCY_KEY_HEADER = "X-Saas-Idempotency-Key";
export const EXPECTED_VERSION_HEADER = "X-Saas-Expected-Version";

/** Loads the store's connection or throws the caller-facing 503 used today. */
export async function requireWritableConnection(
  storeId: string,
): Promise<StoreConnectionRow> {
  const connection = await getConnectionByStoreId(storeId);
  if (!connection || connection.status !== "connected" || !connection.siteUrl) {
    throw new ServiceUnavailableError(
      "Store is not connected to WordPress. Connect the store first.",
    );
  }
  return connection;
}

interface ClaimOptions {
  /** Statuses eligible for a normal claim. Default: pending + failed. */
  allowStatuses?: WpCommandStatus[];
  /** Also re-claim a `sending` row older than the stale window (crash recovery). */
  allowStaleSending?: boolean;
  /** Enforce the max-attempt ceiling. Default true; false only for manual retry. */
  enforceMaxAttempts?: boolean;
}

/**
 * Atomically claims a command for exactly one execution attempt: flips it to
 * `sending` and increments `attempts` in a SINGLE conditional UPDATE. If two
 * workers (or a worker and the request path, or two sweeper ticks) race, only
 * one UPDATE matches and returns a row — the others get null and must not run.
 * This is THE guard against duplicate execution / concurrent double-refund.
 *
 * By default it claims `pending`/`failed` rows and, for crash recovery, a
 * `sending` row that has not been touched within the stale window. A freshly
 * in-flight `sending` command is never re-claimed, so a legitimately running
 * attempt is never duplicated.
 */
export async function claimCommand(
  commandId: string,
  opts: ClaimOptions = {},
): Promise<WpCommandRow | null> {
  const allowStatuses = opts.allowStatuses ?? ["pending", "failed"];
  const allowStaleSending = opts.allowStaleSending ?? true;
  const enforceMax = opts.enforceMaxAttempts ?? true;
  const staleCutoff = new Date(Date.now() - env.WP_COMMAND_STALE_SENDING_MS);

  const statusMatch = allowStaleSending
    ? or(
        inArray(wpCommands.status, allowStatuses),
        and(
          eq(wpCommands.status, "sending"),
          lte(wpCommands.updatedAt, staleCutoff),
        ),
      )
    : inArray(wpCommands.status, allowStatuses);

  const conditions = [eq(wpCommands.id, commandId), statusMatch];
  if (enforceMax) {
    conditions.push(lt(wpCommands.attempts, env.WP_COMMAND_MAX_ATTEMPTS));
  }

  const [claimed] = await db
    .update(wpCommands)
    .set({
      status: "sending",
      attempts: sql`${wpCommands.attempts} + 1`,
      nextAttemptAt: null,
      updatedAt: new Date(),
    })
    .where(and(...conditions))
    .returning();
  return claimed ?? null;
}

interface FinalizeFields {
  status: WpCommandStatus;
  result?: unknown;
  lastError?: string | null;
  nextAttemptAt?: Date | null;
}

async function finalize(
  commandId: string,
  fields: FinalizeFields,
): Promise<WpCommandRow> {
  const now = new Date();
  const [updated] = await db
    .update(wpCommands)
    .set({
      status: fields.status,
      result: fields.result === undefined ? undefined : fields.result,
      lastError: fields.lastError === undefined ? undefined : fields.lastError,
      nextAttemptAt:
        fields.nextAttemptAt === undefined ? undefined : fields.nextAttemptAt,
      updatedAt: now,
      completedAt: now,
    })
    .where(eq(wpCommands.id, commandId))
    .returning();
  if (!updated) {
    throw new Error("Failed to finalize WordPress command");
  }
  return updated;
}

/** Best-effort audit of a command transition; never throws. */
async function auditCommandOutcome(
  row: WpCommandRow,
  message: string,
): Promise<void> {
  const action =
    row.status === "succeeded"
      ? AUDIT_ACTIONS.WP_COMMAND_EXECUTED
      : row.status === "conflict"
        ? AUDIT_ACTIONS.WP_COMMAND_CONFLICT
        : AUDIT_ACTIONS.WP_COMMAND_FAILED;
  await recordAuditLog({
    storeId: row.storeId,
    userId: row.createdBy ?? null,
    action,
    entityType: AUDIT_ENTITY_TYPES.WP_COMMAND,
    entityId: row.id,
    message,
    metadata: {
      domain: row.domain,
      action: row.action,
      targetWpId: row.targetWpId,
      status: row.status,
      attempts: row.attempts,
    },
  });
}

/** Best-effort failure notification; never throws, never breaks the command. */
async function notifyCommandFailure(row: WpCommandRow): Promise<void> {
  try {
    await createNotification({
      storeId: row.storeId,
      type: "wp_command_failed",
      title: "فشل أمر ووردبريس",
      message: `تعذّر تنفيذ الأمر (${row.domain}.${row.action}) على متجر ووردبريس. تتم إعادة المحاولة تلقائيًا، ويمكن أيضًا إعادة المحاولة من مركز الأوامر.`,
      severity: row.status === "dead" ? "error" : "warning",
      metadata: {
        commandId: row.id,
        domain: row.domain,
        action: row.action,
        targetWpId: row.targetWpId,
        attempts: row.attempts,
      },
    });
  } catch (err) {
    logger.error(
      { err, commandId: row.id },
      "Failed to notify command failure",
    );
  }
}

/** Records the terminal/interim outcome of a completed attempt on a claimed row. */
async function finalizeOutcome(
  claimed: WpCommandRow,
  result: WpRequestResult,
): Promise<WpCommandRow> {
  const kind = classifyResult(result);

  if (kind === "success") {
    const row = await finalize(claimed.id, {
      status: "succeeded",
      result: result.data ?? null,
      lastError: null,
      nextAttemptAt: null,
    });
    await auditCommandOutcome(
      row,
      `نفّذ أمر ووردبريس: ${row.domain}.${row.action}`,
    );
    return row;
  }

  if (kind === "conflict") {
    const row = await finalize(claimed.id, {
      status: "conflict",
      lastError: result.message.slice(0, 1000),
      nextAttemptAt: null,
    });
    await auditCommandOutcome(
      row,
      `تعارض أمر ووردبريس (تم تعديل الكيان في ووردبريس): ${row.domain}.${row.action}`,
    );
    return row;
  }

  // A failure — transient (retryable) or permanent. `attempts` was already
  // incremented by the claim, so it is the count of the attempt that just ran.
  const attempts = claimed.attempts;
  const lastError = result.message.slice(0, 1000);

  if (shouldScheduleRetry(kind, attempts)) {
    const delayMs = computeRetryDelayMs(attempts);
    const nextAttemptAt = new Date(Date.now() + delayMs);
    const row = await finalize(claimed.id, {
      status: "failed",
      lastError,
      nextAttemptAt,
    });
    await auditCommandOutcome(
      row,
      `فشل أمر ووردبريس: ${row.domain}.${row.action}`,
    );
    await notifyCommandFailure(row);
    // Best-effort fast retry; the DB (next_attempt_at) + sweeper are the durable
    // backstop if this enqueue is lost or Redis is briefly unavailable.
    await enqueueWpCommand(row.id, attempts, { delayMs }).catch((err) => {
      logger.error(
        { err, commandId: row.id },
        "Failed to enqueue command retry",
      );
    });
    return row;
  }

  // Permanent failure, or a transient failure that exhausted its attempts.
  const status: WpCommandStatus =
    kind === "transient" && attempts >= env.WP_COMMAND_MAX_ATTEMPTS
      ? "dead"
      : "failed";
  const row = await finalize(claimed.id, {
    status,
    lastError,
    nextAttemptAt: null,
  });
  await auditCommandOutcome(
    row,
    `فشل أمر ووردبريس: ${row.domain}.${row.action}`,
  );
  await notifyCommandFailure(row);
  return row;
}

interface PerformOptions {
  /** Re-throw a config/availability error (missing key etc.) after recording it,
   *  so the synchronous caller can surface the precise 503. The worker sets false. */
  rethrowConfigError?: boolean;
}

/**
 * Sends one signed attempt for an already-claimed command and persists the
 * outcome. Preserves HMAC signing (via wpRequest), the command id, idempotency
 * key, and compare-and-set header exactly as the inline path always did.
 */
export async function performClaimedCommand(
  connection: StoreConnectionRow,
  claimed: WpCommandRow,
  opts: PerformOptions = {},
): Promise<WpCommandRow> {
  const route = resolveCommandRoute(
    claimed.domain as WpCommandDomain,
    claimed.action,
    { targetWpId: claimed.targetWpId, payload: claimed.payload },
  );

  const headers: Record<string, string> = {
    [COMMAND_ID_HEADER]: claimed.id,
    [IDEMPOTENCY_KEY_HEADER]: claimed.idempotencyKey,
  };
  if (claimed.expectedVersion) {
    headers[EXPECTED_VERSION_HEADER] = claimed.expectedVersion;
  }

  let result: WpRequestResult;
  try {
    result = await wpRequest(
      connection,
      route.method,
      route.path,
      claimed.payload ?? undefined,
      { headers },
    );
  } catch (err) {
    // resolveSecret / SSRF guard throw typed 503s: a config/availability problem
    // an automatic retry cannot fix. Record as a (permanent) failure, no retry.
    const message =
      err instanceof Error ? err.message : "Outbound delivery unavailable.";
    const row = await finalize(claimed.id, {
      status: "failed",
      lastError: message.slice(0, 1000),
      nextAttemptAt: null,
    });
    await auditCommandOutcome(
      row,
      `فشل أمر ووردبريس: ${row.domain}.${row.action}`,
    );
    await notifyCommandFailure(row);
    if (opts.rethrowConfigError) throw err;
    return row;
  }

  return finalizeOutcome(claimed, result);
}

/**
 * The worker entry point: claim the command by its trusted id (deriving all
 * tenant/store context from the persisted row, never from the queue payload) and
 * run one attempt. Returns null when the command was already claimed elsewhere,
 * is terminal, or is out of attempts — so a duplicate job is a safe no-op.
 */
export async function executeCommandById(
  commandId: string,
): Promise<WpCommandRow | null> {
  const claimed = await claimCommand(commandId);
  if (!claimed) return null;

  let connection: StoreConnectionRow;
  try {
    connection = await requireWritableConnection(claimed.storeId);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Store is not connected.";
    const row = await finalize(claimed.id, {
      status: "failed",
      lastError: message.slice(0, 1000),
      nextAttemptAt: null,
    });
    await auditCommandOutcome(
      row,
      `فشل أمر ووردبريس: ${row.domain}.${row.action}`,
    );
    await notifyCommandFailure(row);
    return row;
  }

  return performClaimedCommand(connection, claimed, {
    rethrowConfigError: false,
  });
}

export interface RecoverableCommand {
  id: string;
  attempts: number;
  status: string;
}

/**
 * Finds commands the sweeper should push back onto the queue: `failed` rows whose
 * scheduled retry is due, and `sending` rows stuck past the stale window (a
 * worker crashed mid-flight). Bounded by batch size and the max-attempt ceiling,
 * so recovery can never become an infinite loop.
 */
export async function findRecoverableCommands(
  limit: number,
): Promise<RecoverableCommand[]> {
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - env.WP_COMMAND_STALE_SENDING_MS);
  return db
    .select({
      id: wpCommands.id,
      attempts: wpCommands.attempts,
      status: wpCommands.status,
    })
    .from(wpCommands)
    .where(
      and(
        lt(wpCommands.attempts, env.WP_COMMAND_MAX_ATTEMPTS),
        or(
          and(
            eq(wpCommands.status, "failed"),
            isNotNull(wpCommands.nextAttemptAt),
            lte(wpCommands.nextAttemptAt, now),
          ),
          and(
            eq(wpCommands.status, "sending"),
            lte(wpCommands.updatedAt, staleCutoff),
          ),
        ),
      ),
    )
    .orderBy(wpCommands.nextAttemptAt)
    .limit(limit);
}

/**
 * One recovery sweep: re-enqueue due retries and stale in-flight commands. It
 * only ENQUEUES — the worker's atomic claim decides who actually runs, so it is
 * safe to run concurrently with multiple workers and never double-executes.
 * Enqueue is keyed per (command, attempt) so concurrent sweeps de-duplicate.
 * Logs sanitized ids/statuses only — never payloads or secrets.
 */
export async function sweepRecoverableCommands(): Promise<{
  scanned: number;
  enqueued: number;
}> {
  const rows = await findRecoverableCommands(env.WP_COMMAND_SWEEP_BATCH);
  let enqueued = 0;
  for (const row of rows) {
    try {
      await enqueueWpCommand(row.id, row.attempts);
      enqueued += 1;
      logger.info(
        { commandId: row.id, status: row.status, attempts: row.attempts },
        "Recovery sweeper re-enqueued command",
      );
    } catch (err) {
      logger.error(
        { err, commandId: row.id },
        "Recovery sweeper enqueue failed",
      );
    }
  }
  if (rows.length > 0) {
    logger.info({ scanned: rows.length, enqueued }, "Recovery sweep complete");
  }
  return { scanned: rows.length, enqueued };
}
