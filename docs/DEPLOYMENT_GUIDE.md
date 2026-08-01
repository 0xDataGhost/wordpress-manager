# Deployment Guide

This repository deploys to a self-managed Linux VPS. GitHub Actions builds the
applications, copies artifacts over SSH/rsync to `/var/www/wordpress-manager`,
runs one gated database migration command, and then restarts the long-lived
processes with systemd.

> A push to `main` automatically runs the production deployment in
> `.github/workflows/deploy.yml`. Do not merge until the server prerequisites
> below have been installed and verified. The local, untracked `render.yaml` is
> not part of this deployment path.

## Runtime topology

| Component | Process | Network | Supervisor |
|---|---|---|---|
| API | `node dist/index.js` | HTTP on `HOST`/`PORT` (default `0.0.0.0:4000`) | `wordpress-manager-api.service` |
| WP-command worker | `node dist/worker.js` | No HTTP listener or exposed port | `wordpress-manager-worker.service` |
| Dashboard | static files in `apps/dashboard/dist` | served by the existing web server/CDN | none |
| PostgreSQL | external via `DATABASE_URL` | private | provider/server managed |
| Redis/BullMQ | external via `REDIS_URL` | private | provider/server managed |

The API and worker use the same build, working directory, validated environment
file, database, Redis instance, JWT configuration, and connector encryption
key. Pino records `service=api` and `service=worker`; journald also separates
them with `wordpress-manager-api` and `wordpress-manager-worker` identifiers.

## Server assumptions

- Linux with systemd and Node.js 22 available as `node` in
  `/usr/local/bin`, `/usr/bin`, or `/bin`.
- Application directory: `/var/www/wordpress-manager/api`.
- A non-login service account and group named `wordpress-manager`.
- The GitHub Actions SSH deploy user can write the application/dashboard
  directories and belongs to the `wordpress-manager` group.
- PostgreSQL and Redis are already provisioned and reachable from the VPS.
- A TLS reverse proxy routes API traffic to the configured API port.
- The deploy user has narrowly scoped, passwordless sudo permission to restart
  the two named systemd units. It does not need general passwordless sudo.

The previous `/usr/local/bin/restart-manager-api` helper is external to Git and
is no longer used by `scripts/remote-deploy.sh`. Before enabling these units,
identify and disable any legacy API supervisor that would otherwise start a
second `node dist/index.js` process.

## One-time server installation

### 1. Create the service account and directories

Run as an administrator, substituting the real existing SSH deploy user for
`<deploy-user>`:

```bash
sudo useradd --system --home-dir /var/www/wordpress-manager \
  --shell /usr/sbin/nologin wordpress-manager
sudo install -d -o <deploy-user> -g wordpress-manager -m 2775 \
  /var/www/wordpress-manager/api \
  /var/www/wordpress-manager/dashboard \
  /var/www/wordpress-manager/deploy/systemd
sudo usermod -aG wordpress-manager <deploy-user>
```

If the account or directories already exist, reconcile ownership and group
membership instead of recreating them. Re-login the deploy user after changing
group membership.

### 2. Install the reviewed service templates

Copy the exact files from `deploy/systemd/` to the server, review `User`,
`Group`, paths, and Node availability, then install them root-owned:

```bash
sudo install -o root -g root -m 0644 \
  /var/www/wordpress-manager/deploy/systemd/wordpress-manager-api.service \
  /etc/systemd/system/wordpress-manager-api.service
sudo install -o root -g root -m 0644 \
  /var/www/wordpress-manager/deploy/systemd/wordpress-manager-worker.service \
  /etc/systemd/system/wordpress-manager-worker.service
sudo systemctl daemon-reload
sudo systemctl enable wordpress-manager-api.service wordpress-manager-worker.service
```

`enable` prepares boot-time startup; it does not need to start either unit
before the first gated deployment.

### 3. Grant only the restart privileges used by CI

Use `command -v systemctl` on the server and create a sudoers drop-in with that
absolute path. Example for the common `/usr/bin/systemctl` location:

```text
<deploy-user> ALL=(root) NOPASSWD: /usr/bin/systemctl restart wordpress-manager-worker.service
<deploy-user> ALL=(root) NOPASSWD: /usr/bin/systemctl restart wordpress-manager-api.service
```

Validate with `sudo visudo -cf /etc/sudoers.d/wordpress-manager-deploy`.
The unprivileged deploy user must also be able to run `systemctl is-active`
for both units; this is normally allowed by systemd without sudo.

### 4. Install the shared validated environment

Generate secret values outside the repository:

```bash
cd apps/api
npm run secrets:generate
```

Store the resulting production values in
`/var/www/wordpress-manager/api/.env`, owned by the service account and not by
Git:

```bash
sudo chown wordpress-manager:wordpress-manager /var/www/wordpress-manager/api/.env
sudo chmod 0640 /var/www/wordpress-manager/api/.env
```

The deploy user must remain in the `wordpress-manager` group so the SSH-run
migration can read this file. No other users receive access.

Both services import the complete `apps/api/src/config/env.ts` schema, so they
must share the same validated file. Production essentials include:

- `NODE_ENV=production`, explicit non-wildcard `CORS_ORIGIN`
- `DATABASE_URL`, `REDIS_URL`
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and their expiry settings
- `CONNECTOR_ENCRYPTION_KEY` for signed WordPress command execution
- `PASSWORD_RESET_HASH_KEY` in every production environment and
  `PASSWORD_RESET_EMAIL_ENABLED=false` until delivery is intentionally enabled
- `SMTP_HOST`, `SMTP_FROM` only when `PASSWORD_RESET_EMAIL_ENABLED=true`;
  SMTP username/password must be set together when authentication is used
- per-purpose digital/customer token keys when those features are enabled
- common runtime settings such as `LOG_LEVEL`, `SHUTDOWN_TIMEOUT_MS`, and
  `WP_HTTP_TIMEOUT_MS`

Worker tuning variables (`WP_COMMAND_QUEUE_CONCURRENCY`, attempt/backoff,
jitter, sweep interval/batch, and stale-sending threshold) have validated safe
defaults. `PORT` may exist in the shared file, but the worker never creates an
HTTP server or listens on it.

Both systemd units read this same inventory. The worker ignores the reset-email
flag operationally, while the API fails closed: disabled forgot-password calls
perform no account lookup, token persistence, or email attempt and return a
typed `PASSWORD_RESET_EMAIL_DISABLED` 503 suitable for the Dashboard.

## Automated deployment sequence

On a push to `main`, GitHub Actions:

1. Builds and audits API and Dashboard dependencies.
2. Copies API `dist`, manifests, migrations, Dashboard assets, and the reviewed
   systemd templates to the VPS.
3. Runs `scripts/remote-deploy.sh` over SSH.
4. Runs `npm ci --omit=dev` before any migration or restart.
5. Runs `node -r dotenv/config dist/db/migrate.js` exactly once. Drizzle applies
   unapplied journal entries in numeric order, including `0027` before `0028`.
6. Only after migration success, restarts and checks the worker.
7. Only after worker success, restarts and checks the API.

The units do not run migrations in `ExecStartPre`, preventing duplicate or
racing migration invocations.

### Failure behavior

The remote script uses `set -euo pipefail`:

- Dependency-install failure: no migration and no restart.
- Migration failure: non-zero deploy; neither service is restarted.
- Worker restart or active-state failure: non-zero deploy; API is not restarted.
- API restart or active-state failure: non-zero deploy.

Artifacts are copied before the remote gate. Existing Node processes retain
their already-loaded code if the install/migration gate fails, but the files on
disk contain the attempted release. Repair or restore the on-disk release
before any manual restart.

## Process lifecycle and logs

Both units send `SIGTERM` on stop. `TimeoutStopSec=20s` exceeds the application
default `SHUTDOWN_TIMEOUT_MS=10000`, allowing the API to drain HTTP connections
and the worker to stop consuming, drain in-flight BullMQ jobs, and close queue,
Redis, and PostgreSQL connections. The worker uses `Restart=on-failure` with a
five-second delay; an intentional `systemctl stop` is not restarted.

```bash
systemctl status wordpress-manager-api.service wordpress-manager-worker.service
journalctl -u wordpress-manager-api.service -f
journalctl -u wordpress-manager-worker.service -f
curl -fsS https://<api-host>/health/live
curl -fsS https://<api-host>/health
```

The worker has no HTTP health endpoint. Its deployment health signal is an
active systemd state plus the `WP command worker started` log; operational
monitoring should additionally alert on worker downtime and growing
`failed`/`dead` command counts.

## Required non-production staging smoke (not yet performed)

No separate staging VPS or staging store is currently available. The disposable
WooCommerce E2E suite is automated pre-deployment evidence, not a real staging
deployment. When staging exists, complete this checklist before production:

1. Install both units and deploy the API/worker with migrations through `0028`.
2. Confirm `/health` and `/health/live`, API logs, and worker startup logs.
3. Stop only the staging WordPress store.
4. Submit one order-note create command with a stable UUID `idempotencyKey`.
5. Confirm HTTP 503 reports `recoveryScheduled: true`, one command row exists,
   and `next_attempt_at` is set.
6. Resubmit the identical payload/key and confirm there is still one command.
7. Restart WordPress and confirm the worker reaches `succeeded` without a
   manual retry and creates exactly one WooCommerce note.
8. Repeat the existing signed-request negative checks to confirm missing,
   tampered, stale, and body-modified HMAC requests remain rejected.
9. Send SIGTERM with `systemctl stop wordpress-manager-worker`; confirm
   `Worker shutdown complete` and a clean exit.
10. Start the worker again and confirm pending PostgreSQL/Redis-backed work is
    preserved and completed.

## Rollback

Keep the previous known-good API and Dashboard artifacts available before a
production deployment. For this release, migrations `0027` and `0028` are
additive, so rollback leaves their columns and indexes in place.

1. Stop the worker to halt new background attempts:
   `sudo systemctl stop wordpress-manager-worker.service`.
2. Restore the previous API `dist`, `package.json`, and `package-lock.json`, then
   run `npm ci --omit=dev` in the API directory.
3. Restore the previous Dashboard static build if it changed.
4. Restart and verify the previous API service.
5. If the previous release includes the worker, restart and verify it. If not,
   leave the worker disabled; pending command rows remain durable for a later
   compatible worker.
6. Do not drop the `0027`/`0028` schema objects. No destructive down migration
   is authored or required for the prior code.

Database restoration is a separate operator decision. Take and verify a backup
before any future destructive migration; this task does not add a backup gate.
