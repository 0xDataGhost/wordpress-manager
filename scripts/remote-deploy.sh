#!/usr/bin/env bash
#
# Remote deploy step, executed on the production VPS over SSH by
# .github/workflows/deploy.yml (piped in via `ssh ... 'bash -s'`).
#
# CORRECTNESS GUARANTEE: the database migration MUST succeed before the API is
# restarted. Everything runs under `set -euo pipefail`, so if the migration
# exits non-zero the script aborts immediately and the restart line below is
# NEVER reached — the API is never restarted against a schema that does not
# match the freshly deployed code.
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
# The three actions are overridable via env vars for ONE reason only: so the
# gate can be exercised in CI without a real server (see remote-deploy.test.sh).
# Production passes no overrides and uses the defaults below. The values are
# trusted constants (never user input); `bash -c` is used purely to allow the
# test to substitute a stub command.
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/wordpress-manager/api}"
: "${INSTALL_CMD:=npm ci --omit=dev}"
: "${MIGRATE_CMD:=node -r dotenv/config dist/db/migrate.js}"
: "${RESTART_CMD:=sudo /usr/local/bin/restart-manager-api}"

cd "$APP_DIR"
bash -c "$INSTALL_CMD"
bash -c "$MIGRATE_CMD"   # migration gate: a failure aborts here under `set -e`
bash -c "$RESTART_CMD"   # only reached when the migration succeeded
