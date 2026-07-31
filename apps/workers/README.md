# Workers (BullMQ)

The background worker that executes and automatically retries **SaaS → WordPress
commands**, and runs the **recovery sweeper** (finding F-P1-16), lives in the API
package so it reuses the exact same services (DB, Redis, config, logger, and the
shared command executor) **without duplicating any business logic**. There is no
workspace/monorepo tooling in this repo, so a standalone package here would have
to either duplicate that logic or add cross-package build plumbing — neither is
warranted for this incremental step. A dedicated `apps/workers` package can be
split out later once workspace tooling exists; the executor is already extracted
(`apps/api/src/modules/wp-commands/wp-commands.executor.ts`) so that move would be
mechanical.

## Run the worker

```bash
# from apps/api — production (compiled)
npm run build && npm run worker:start
```

```bash
# from apps/api — run without building (used by the E2E harness)
npm run worker
```

```bash
# from apps/api — local development with hot reload
npm run worker:dev
```

The worker reads the **same `.env` as the API**. It performs fail-fast dependency
checks (PostgreSQL + Redis), then:

- consumes the `wp_command_execute` queue and runs one signed attempt per command
  via the shared executor (atomic claim → HMAC-signed connector request →
  persisted outcome), and
- runs the `wp_command_sweep` **BullMQ Job Scheduler** on
  `WP_COMMAND_SWEEP_INTERVAL_MS`, re-enqueuing due retries and stale in-flight
  commands.

It exposes **no HTTP server** (no deployment convention requires a worker health
port); liveness is observed through structured logs and BullMQ. It shuts down
gracefully on `SIGTERM`/`SIGINT`, draining in-flight jobs before releasing
connections.

## What is NOT on the worker yet

By design, only the WP-command execution/recovery path is moved here. Webhook
processing, initial sync, digital fulfilment, email delivery, and the periodic
alert/report/batch automations (finding F-P1-17) still run inline / via the
`automations:run` CLI and are migrated in later tasks.

## Configuration

See the `WP_COMMAND_*` block in `apps/api/.env.example` for the worker's tunables
(concurrency, max attempts, backoff bounds, sweep interval, stale-sending window).
