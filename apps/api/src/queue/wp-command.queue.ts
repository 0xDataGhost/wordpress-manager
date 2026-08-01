import type { Queue } from "bullmq";
import { createQueue } from "./index";

/**
 * Queue that carries SaaS -> WordPress command EXECUTION to the background
 * worker (F-P1-16). The job body carries ONLY the trusted command id — never
 * connector secrets, raw command payloads, API keys, signatures, idempotency
 * keys, or customer data. The worker loads the persisted command by id and
 * derives all tenant/store context from that row, so a tampered queue payload
 * cannot cause cross-tenant execution.
 */
export const WP_COMMAND_QUEUE = "wp_command_execute";

/** Queue the recovery-sweeper Job Scheduler runs on (F-P1-16 / F-P1-17). */
export const WP_COMMAND_SWEEP_QUEUE = "wp_command_sweep";

/** The ONLY field placed on the queue: a trusted command identifier. */
export interface WpCommandJobData {
  commandId: string;
}

export function getWpCommandQueue(): Queue<WpCommandJobData> {
  return createQueue(WP_COMMAND_QUEUE) as unknown as Queue<WpCommandJobData>;
}

export function getWpCommandSweepQueue(): Queue {
  return createQueue(WP_COMMAND_SWEEP_QUEUE);
}

/** Minimal surface enqueueWpCommand needs — lets tests inject a fake queue. */
export interface CommandEnqueueTarget {
  add(
    name: string,
    data: WpCommandJobData,
    opts: { jobId: string; delay?: number },
  ): Promise<unknown>;
}

/**
 * Enqueues one command for background execution/retry. `attempts` is the row's
 * current attempt count; folding it into the jobId means repeated enqueues for
 * the SAME not-yet-run attempt de-duplicate, while a fresh attempt gets a fresh
 * id (so a completed BullMQ job never blocks the next retry). Double execution
 * is prevented at the DB layer by the atomic claim, not by the queue.
 *
 * The job body is exactly `{ commandId }` — never secrets, raw payloads, keys,
 * signatures, idempotency keys, or customer data. `queue` is injectable so this
 * invariant can be asserted without a live Redis.
 */
export async function enqueueWpCommand(
  commandId: string,
  attempts: number,
  opts: { delayMs?: number } = {},
  queue: CommandEnqueueTarget = getWpCommandQueue(),
): Promise<void> {
  const delay =
    opts.delayMs && opts.delayMs > 0 ? Math.round(opts.delayMs) : undefined;
  // Separator is "-" not ":" — BullMQ forbids ":" in a custom job id.
  await queue.add(
    "execute",
    { commandId },
    { jobId: `${commandId}-${attempts}`, delay },
  );
}
