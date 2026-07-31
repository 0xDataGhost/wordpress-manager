import { Worker, type Job } from "bullmq";
import { bullConnection } from "./connection";
import { env } from "../config/env";
import { createLogger } from "../lib/logger";
import {
  executeCommandById,
  sweepRecoverableCommands,
} from "../modules/wp-commands/wp-commands.executor";
import {
  WP_COMMAND_QUEUE,
  WP_COMMAND_SWEEP_QUEUE,
  getWpCommandSweepQueue,
  type WpCommandJobData,
} from "./wp-command.queue";

const log = createLogger("worker");

/**
 * Consumes wp_command_execute jobs. Each job carries only a command id; the
 * executor loads the row, derives tenant/store context from it, atomically
 * claims it, and runs one signed attempt. A normal command failure is NOT a job
 * failure — the retry is scheduled by the executor (next_attempt_at + re-enqueue)
 * so BullMQ's own job-retry never double-drives our DB-owned retry policy.
 */
export function startWpCommandWorker(): Worker<WpCommandJobData> {
  const worker = new Worker<WpCommandJobData>(
    WP_COMMAND_QUEUE,
    async (job: Job<WpCommandJobData>) => {
      const row = await executeCommandById(job.data.commandId);
      // Return sanitized outcome only — never payloads, results, or secrets.
      return {
        commandId: job.data.commandId,
        status: row?.status ?? "noop",
        attempts: row?.attempts ?? null,
      };
    },
    {
      connection: bullConnection,
      concurrency: env.WP_COMMAND_QUEUE_CONCURRENCY,
    },
  );
  worker.on("failed", (job, err) =>
    log.error({ err, jobId: job?.id }, "wp-command job errored"),
  );
  worker.on("error", (err) => log.error({ err }, "wp-command worker error"));
  return worker;
}

/** Consumes the periodic sweep job: re-enqueues due retries + stale in-flight. */
export function startSweeperWorker(): Worker {
  const worker = new Worker(
    WP_COMMAND_SWEEP_QUEUE,
    async () => sweepRecoverableCommands(),
    { connection: bullConnection, concurrency: 1 },
  );
  worker.on("error", (err) => log.error({ err }, "sweeper worker error"));
  return worker;
}

/**
 * Registers the recovery sweeper as a BullMQ Job Scheduler (the supported
 * mechanism, not the deprecated repeatable-job API). upsert is idempotent, so
 * running several worker instances converges on ONE schedule.
 */
export async function registerCommandSweeper(): Promise<void> {
  await getWpCommandSweepQueue().upsertJobScheduler(
    "wp-command-sweeper",
    { every: env.WP_COMMAND_SWEEP_INTERVAL_MS },
    {
      name: "sweep",
      data: {},
      opts: { removeOnComplete: true, removeOnFail: 100 },
    },
  );
}
