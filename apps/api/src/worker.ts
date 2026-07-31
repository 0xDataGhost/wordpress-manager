import { env } from "./config/env";
import { createLogger } from "./lib/logger";
import { checkDatabaseConnection, closeDatabase } from "./db";
import { checkRedisConnection, closeRedis } from "./redis";
import { checkQueueConnection } from "./queue/connection";
import { closeQueues } from "./queue";
import {
  registerCommandSweeper,
  startSweeperWorker,
  startWpCommandWorker,
} from "./queue/wp-command.worker";

/**
 * Background worker process (F-P1-16). It executes and automatically retries
 * SaaS -> WordPress commands and runs the recovery sweeper, so a temporary
 * WordPress/network failure recovers on its own instead of waiting for a manual
 * Command Center retry. It shares the API's config, DB, Redis, logger, and — via
 * the extracted executor — the exact same signed-request logic (no duplication).
 * No HTTP server: there is no deployment convention requiring a worker health
 * port; liveness is observed through logs and BullMQ.
 */
const log = createLogger("worker");

/** Fail fast: refuse to start if a critical dependency is unreachable. */
async function verifyDependencies(): Promise<void> {
  await checkDatabaseConnection();
  log.info("PostgreSQL connection OK");
  await checkRedisConnection();
  log.info("Redis connection OK");
  await checkQueueConnection();
  log.info("BullMQ Redis connection OK");
}

async function bootstrap(): Promise<void> {
  try {
    await verifyDependencies();
  } catch (err) {
    log.error({ err }, "Dependency check failed at startup");
    process.exit(1);
  }

  const commandWorker = startWpCommandWorker();
  const sweeperWorker = startSweeperWorker();
  await registerCommandSweeper();
  log.info(
    {
      concurrency: env.WP_COMMAND_QUEUE_CONCURRENCY,
      maxAttempts: env.WP_COMMAND_MAX_ATTEMPTS,
      sweepIntervalMs: env.WP_COMMAND_SWEEP_INTERVAL_MS,
      staleSendingMs: env.WP_COMMAND_STALE_SENDING_MS,
    },
    "WP command worker started",
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, "Worker shutting down...");

    const forceExit = setTimeout(() => {
      log.error("Graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, env.SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();

    try {
      // Stop consuming first so in-flight jobs drain, then release connections.
      await commandWorker.close();
      await sweeperWorker.close();
      await closeQueues();
      await closeRedis();
      await closeDatabase();
      clearTimeout(forceExit);
      log.info("Worker shutdown complete");
      process.exit(0);
    } catch (err) {
      log.error({ err }, "Error during worker shutdown");
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    log.error({ reason }, "Unhandled promise rejection");
  });
  process.on("uncaughtException", (err) => {
    log.error({ err }, "Uncaught exception");
    process.exit(1);
  });
}

void bootstrap();
