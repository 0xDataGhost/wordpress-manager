import { randomUUID } from "node:crypto";
import { and, count, desc, eq } from "drizzle-orm";
import { db } from "../../db";
import {
  wpCommands,
  type WpCommandDomain,
  type WpCommandRow,
  type WpCommandStatus,
} from "../../db/schema/wp-commands";
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from "../../db/schema/audit-logs";
import {
  ConflictError,
  IdempotencyKeyReuseError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "../../lib/errors";
import { computeRequestFingerprint } from "../../lib/request-fingerprint";
import { recordAuditLog } from "../audit-logs/audit-logs.service";
import {
  claimCommand,
  performClaimedCommand,
  requireWritableConnection,
} from "./wp-commands.executor";
import { resolveCommandRoute } from "./wp-commands.routes-map";

/**
 * The command outbox (Phase 25, plan3 §2.1): the SINGLE write path for every
 * SaaS -> WordPress mutation. A command is recorded BEFORE it is attempted,
 * carries a per-store idempotency key on every attempt (the connector replays
 * the stored result instead of re-applying), and travels with its command id
 * so the webhooks the mutation fires can be recognized as echoes.
 *
 * Execution runs the first attempt inline (synchronous) exactly as before, then
 * a transient failure schedules an AUTOMATIC background retry (F-P1-16): the row
 * carries `next_attempt_at`, the background worker retries with bounded backoff,
 * and a sweeper recovers anything stuck. The heavy lifting — the atomic claim,
 * the signed request, and the retry policy — lives in wp-commands.executor.ts so
 * the worker reuses it without duplicating logic. Failed commands also stay
 * retryable by hand from the Command Center.
 */

// Re-exported so existing importers keep a stable path to these header names.
export {
  COMMAND_ID_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  EXPECTED_VERSION_HEADER,
} from "./wp-commands.executor";

export interface RunWpCommandInput {
  storeId: string;
  domain: WpCommandDomain;
  /** Verb within the domain, e.g. "create", "update", "add_digital_note". */
  action: string;
  /** WooCommerce id of the target entity; null for creates. */
  targetWpId?: number | null;
  /** Normalized request body sent to the connector. Never secrets. */
  payload?: unknown;
  /** Compare-and-set token (entity date_modified the SaaS last saw). */
  expectedVersion?: string | null;
  /**
   * Idempotency key, unique per store. Callers that can retry the SAME logical
   * operation (e.g. refunds) MUST pass a stable key; defaults to a fresh UUID.
   */
  idempotencyKey?: string;
  /** Acting dashboard user; null/undefined for automation/system commands. */
  createdBy?: string | null;
}

export interface ListWpCommandsFilter {
  status?: WpCommandStatus;
  domain?: WpCommandDomain;
  page: number;
  limit: number;
}

export interface ListWpCommandsResult {
  items: WpCommandRow[];
  total: number;
  page: number;
  limit: number;
}

export interface WpCommandStats {
  total: number;
  byStatus: Record<WpCommandStatus, number>;
}

/**
 * Records the command (or returns the existing row when the idempotency key
 * was already used — the outbox itself is idempotent at enqueue time).
 */
/**
 * Records the command (idempotent). Exported for the F-P1-19 reuse-contract
 * tests; the public entry point is runWpCommand. Enforces: same (store, key) +
 * same fingerprint → the existing row; same key + different fingerprint → 409.
 */
export async function insertCommand(
  input: RunWpCommandInput,
  idempotencyKey: string,
  fingerprint: string,
): Promise<WpCommandRow> {
  const [inserted] = await db
    .insert(wpCommands)
    .values({
      storeId: input.storeId,
      idempotencyKey,
      domain: input.domain,
      action: input.action,
      targetWpId: input.targetWpId ?? null,
      payload: input.payload ?? null,
      requestFingerprint: fingerprint,
      expectedVersion: input.expectedVersion ?? null,
      status: "pending",
      createdBy: input.createdBy ?? null,
    })
    .onConflictDoNothing({
      target: [wpCommands.storeId, wpCommands.idempotencyKey],
    })
    .returning();
  if (inserted) return inserted;

  // The (store, idempotency_key) already exists. Enforce the reuse contract
  // (F-P1-19): a SAME-fingerprint replay returns the existing command (idempotent,
  // never re-created); a DIFFERENT fingerprint is a key reused for a different
  // request → a typed 409, so it can never silently execute a second action.
  const [existing] = await db
    .select()
    .from(wpCommands)
    .where(
      and(
        eq(wpCommands.storeId, input.storeId),
        eq(wpCommands.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  if (!existing) {
    throw new Error("Failed to record WordPress command");
  }
  if (
    existing.requestFingerprint !== null &&
    existing.requestFingerprint !== fingerprint
  ) {
    throw new IdempotencyKeyReuseError();
  }
  return existing;
}

/**
 * The one entry point modules use to mutate WordPress. Records the command,
 * runs the first attempt inline via an ATOMIC claim (so a concurrent duplicate
 * can never double-execute), and returns the resulting row. A transient failure
 * is recorded with a scheduled automatic retry; an already-terminal command
 * (idempotency replay) returns the stored row without contacting WordPress again.
 */
export async function runWpCommand(
  input: RunWpCommandInput,
): Promise<WpCommandRow> {
  const connection = await requireWritableConnection(input.storeId);
  const idempotencyKey = input.idempotencyKey ?? randomUUID();

  // Canonical request fingerprint (F-P1-19): store-scoped intent, excluding the
  // key/command-id/timestamps/secrets. `storeId` is the authenticated scope from
  // the caller — never client-supplied. Same key + same fingerprint is an
  // idempotent replay; same key + different fingerprint is rejected (409).
  const route = resolveCommandRoute(input.domain, input.action, {
    targetWpId: input.targetWpId ?? null,
    payload: input.payload,
  });
  const fingerprint = computeRequestFingerprint({
    storeId: input.storeId,
    domain: input.domain,
    action: input.action,
    targetWpId: input.targetWpId ?? null,
    expectedVersion: input.expectedVersion ?? null,
    method: route.method,
    path: route.path,
    payload: input.payload,
  });

  const row = await insertCommand(input, idempotencyKey, fingerprint);

  // Enqueue-level idempotency: an already-terminal command is never re-run.
  if (row.status === "succeeded" || row.status === "conflict") return row;

  // Atomically claim for the synchronous first attempt. If another executor (a
  // concurrent request or the background worker) already owns it, return as-is.
  const claimed = await claimCommand(row.id);
  if (!claimed) return row;

  return performClaimedCommand(connection, claimed, {
    rethrowConfigError: true,
  });
}

/**
 * Convenience wrapper preserving the existing module error semantics: throws
 * ConflictError on compare-and-set conflicts and ServiceUnavailableError on
 * delivery failure, returning only succeeded rows.
 */
export async function runWpCommandOrThrow(
  input: RunWpCommandInput,
): Promise<WpCommandRow> {
  const row = await runWpCommand(input);
  if (row.status === "succeeded") return row;
  if (row.status === "conflict") {
    throw new ConflictError(
      "WordPress has a newer version of this entity. Refresh and try again.",
    );
  }
  // A transient failure scheduled for automatic recovery: surface the recovery
  // state (command id + next attempt) so the dashboard can render "retry
  // scheduled" and disable resubmission (F-P1-19). The details carry NO payload,
  // fingerprint, idempotency key, or secrets — only display-safe status fields.
  throw new ServiceUnavailableError(
    `Failed to deliver the change to WooCommerce: ${row.lastError ?? "unknown error"}`,
    {
      commandId: row.id,
      status: row.status,
      recoveryScheduled: row.status === "failed" && row.nextAttemptAt !== null,
      nextAttemptAt: row.nextAttemptAt,
    },
  );
}

/**
 * Confirms a command from its webhook echo (the connector round-tripped our
 * command id). Tenant-scoped; returns the matched row or null when the id does
 * not belong to this store (the webhook is then processed normally).
 */
export async function confirmCommandEcho(
  storeId: string,
  originCommandId: string,
): Promise<WpCommandRow | null> {
  const [row] = await db
    .select()
    .from(wpCommands)
    .where(
      and(eq(wpCommands.storeId, storeId), eq(wpCommands.id, originCommandId)),
    )
    .limit(1);
  if (!row) return null;

  // The inline HTTP response usually finalizes first; the echo is confirmation.
  // If the response was lost (timeout after WP applied the change), the echo is
  // what flips the command to succeeded — and cancels any scheduled retry.
  if (
    row.status === "pending" ||
    row.status === "sending" ||
    row.status === "failed"
  ) {
    const [updated] = await db
      .update(wpCommands)
      .set({
        status: "succeeded",
        lastError: null,
        nextAttemptAt: null,
        updatedAt: new Date(),
        completedAt: new Date(),
      })
      .where(eq(wpCommands.id, row.id))
      .returning();
    return updated ?? row;
  }
  return row;
}

/** Retries a failed/dead command from the Command Center (permission-gated). */
export async function retryWpCommand(
  storeId: string,
  commandId: string,
  userId: string,
): Promise<WpCommandRow> {
  const [row] = await db
    .select()
    .from(wpCommands)
    .where(and(eq(wpCommands.storeId, storeId), eq(wpCommands.id, commandId)))
    .limit(1);
  if (!row) {
    throw new NotFoundError("Command not found");
  }
  if (row.status !== "failed" && row.status !== "dead") {
    throw new ValidationError(
      "Only failed commands can be retried. Conflicted commands need a fresh edit after refreshing.",
    );
  }
  const connection = await requireWritableConnection(storeId);
  await recordAuditLog({
    storeId,
    userId,
    action: AUDIT_ACTIONS.WP_COMMAND_RETRIED,
    entityType: AUDIT_ENTITY_TYPES.WP_COMMAND,
    entityId: row.id,
    message: `أعاد محاولة أمر ووردبريس: ${row.domain}.${row.action}`,
    metadata: {
      domain: row.domain,
      action: row.action,
      attempts: row.attempts,
    },
  });

  // Manual override: claim a failed OR dead row, ignoring the auto-retry ceiling.
  const claimed = await claimCommand(commandId, {
    allowStatuses: ["failed", "dead"],
    allowStaleSending: false,
    enforceMaxAttempts: false,
  });
  if (!claimed) {
    // Raced with an automatic attempt (or already resolved); return current row.
    const [current] = await db
      .select()
      .from(wpCommands)
      .where(eq(wpCommands.id, commandId))
      .limit(1);
    return current ?? row;
  }
  return performClaimedCommand(connection, claimed, {
    rethrowConfigError: false,
  });
}

/** Tenant-scoped, newest-first Command Center list with status/domain filters. */
export async function listWpCommands(
  storeId: string,
  filter: ListWpCommandsFilter,
): Promise<ListWpCommandsResult> {
  const conditions = [eq(wpCommands.storeId, storeId)];
  if (filter.status) conditions.push(eq(wpCommands.status, filter.status));
  if (filter.domain) conditions.push(eq(wpCommands.domain, filter.domain));
  const whereClause = and(...conditions);
  const offset = (filter.page - 1) * filter.limit;

  const [items, totals] = await Promise.all([
    db
      .select()
      .from(wpCommands)
      .where(whereClause)
      .orderBy(desc(wpCommands.createdAt), desc(wpCommands.id))
      .limit(filter.limit)
      .offset(offset),
    db.select({ value: count() }).from(wpCommands).where(whereClause),
  ]);

  return {
    items,
    total: Number(totals[0]?.value ?? 0),
    page: filter.page,
    limit: filter.limit,
  };
}

/** Loads one command within the tenant scope. */
export async function getWpCommandById(
  storeId: string,
  commandId: string,
): Promise<WpCommandRow | null> {
  const [row] = await db
    .select()
    .from(wpCommands)
    .where(and(eq(wpCommands.storeId, storeId), eq(wpCommands.id, commandId)))
    .limit(1);
  return row ?? null;
}

/** Status counts for the Command Center header cards. */
export async function getWpCommandStats(
  storeId: string,
): Promise<WpCommandStats> {
  const rows = await db
    .select({ status: wpCommands.status, value: count() })
    .from(wpCommands)
    .where(eq(wpCommands.storeId, storeId))
    .groupBy(wpCommands.status);

  const byStatus: Record<WpCommandStatus, number> = {
    pending: 0,
    sending: 0,
    succeeded: 0,
    conflict: 0,
    failed: 0,
    dead: 0,
  };
  let total = 0;
  for (const row of rows) {
    const key = row.status as WpCommandStatus;
    const value = Number(row.value);
    if (key in byStatus) byStatus[key] = value;
    total += value;
  }
  return { total, byStatus };
}
