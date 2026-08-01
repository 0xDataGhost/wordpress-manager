#!/usr/bin/env bash
#
# Remote deploy step, executed on the VPS over SSH by
# .github/workflows/deploy.yml (piped in via `ssh ... 'bash -s'`).
#
# CORRECTNESS GUARANTEE: dependencies install first, then the database migration
# runs exactly once. The migration MUST succeed before either long-lived process
# is restarted. Everything runs under `set -euo pipefail`, so any failure aborts
# immediately. The worker is restarted and checked first; if it cannot become
# active, the API restart is not attempted and the deployment fails.
#
# This replaces the previous chain:
#     node --env-file=.env dist/db/migrate.js 2>/dev/null || \
#       node -r dotenv/config dist/db/migrate.js 2>/dev/null || \
#       echo "No migration script found — skipping"
# which sent migration stderr to /dev/null and fell through to a successful
# `echo`, so a genuine migration failure still restarted the API with no signal.
#
# Env loading: we use `-r dotenv/config` (dotenv is a declared dependency of the
# API) rather than `--env-file`, so this does not depend on the server's Node
# version. `.env` is read from the working directory (APP_DIR), which is where
# the server keeps it.
#
# The actions are overridable via env vars for ONE reason only: so the complete
# gate can be exercised in CI without a real server (see remote-deploy.test.sh).
# A real deployment passes no overrides and uses the repository-owned systemd
# units in deploy/systemd. The values are trusted operator constants (never user
# input); `bash -c` is used purely to allow tests to substitute stub commands.
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/wordpress-manager/api}"
: "${INSTALL_CMD:=npm ci --omit=dev}"
: "${MIGRATE_CMD:=node -r dotenv/config dist/db/migrate.js}"
: "${RESTART_WORKER_CMD:=sudo systemctl restart wordpress-manager-worker.service}"
: "${CHECK_WORKER_CMD:=systemctl is-active --quiet wordpress-manager-worker.service}"
: "${RESTART_API_CMD:=sudo systemctl restart wordpress-manager-api.service}"
: "${CHECK_API_CMD:=systemctl is-active --quiet wordpress-manager-api.service}"
: "${SERVICE_STARTUP_GRACE_SECONDS:=2}"

cd "$APP_DIR"
bash -c "$INSTALL_CMD"
bash -c "$MIGRATE_CMD" # migration gate: a failure aborts before either restart

bash -c "$RESTART_WORKER_CMD"
sleep "$SERVICE_STARTUP_GRACE_SECONDS"
bash -c "$CHECK_WORKER_CMD"

bash -c "$RESTART_API_CMD"
sleep "$SERVICE_STARTUP_GRACE_SECONDS"
bash -c "$CHECK_API_CMD"
