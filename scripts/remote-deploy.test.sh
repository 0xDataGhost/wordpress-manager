#!/usr/bin/env bash
#
# Executable proof for the deployment gate: dependencies install before one
# migration run; a FAILED migration starts neither process; a successful
# migration starts and checks worker + API; a worker startup failure fails the
# deployment before the API is restarted.
#
# Runs locally and in CI with no server: the install/migrate/restart commands
# are stubbed via env vars, and "restart" is observed through a marker file.
#     bash scripts/remote-deploy.test.sh
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
script="$here/remote-deploy.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

fail() { echo "FAIL: $1"; exit 1; }
assert_file() { [ -f "$1" ] || fail "expected file: $1"; }
assert_absent() { [ ! -e "$1" ] || fail "did not expect file: $1"; }

run_deploy() {
  APP_DIR="$tmp" \
    INSTALL_CMD="${INSTALL_CMD:-true}" \
    MIGRATE_CMD="$MIGRATE_CMD" \
    RESTART_WORKER_CMD="$RESTART_WORKER_CMD" \
    CHECK_WORKER_CMD="$CHECK_WORKER_CMD" \
    RESTART_API_CMD="$RESTART_API_CMD" \
    CHECK_API_CMD="$CHECK_API_CMD" \
    SERVICE_STARTUP_GRACE_SECONDS=0 \
    bash "$script" >/dev/null 2>&1
}

# ── Case 1: migration FAILS → neither process starts ─────────────────────────
rm -f "$tmp/migrated" "$tmp/worker-restarted" "$tmp/api-restarted"
MIGRATE_CMD="printf 'run\\n' >> '$tmp/migrated'; exit 1"
RESTART_WORKER_CMD="touch '$tmp/worker-restarted'"
CHECK_WORKER_CMD="true"
RESTART_API_CMD="touch '$tmp/api-restarted'"
CHECK_API_CMD="true"
run_deploy
rc=$?
[ "$rc" -ne 0 ] || fail "expected non-zero exit when the migration fails, got $rc"
assert_file "$tmp/migrated"
[ "$(wc -l < "$tmp/migrated" | tr -d ' ')" = "1" ] || fail "migration did not run exactly once"
assert_absent "$tmp/worker-restarted"
assert_absent "$tmp/api-restarted"
echo "PASS  migration failure starts neither worker nor API (exit=$rc)"

# ── Case 2: migration SUCCEEDS once → both services start and are active ─────
rm -f "$tmp/migrated" "$tmp/worker-restarted" "$tmp/api-restarted" "$tmp/order"
INSTALL_CMD="printf 'install\\n' >> '$tmp/order'"
MIGRATE_CMD="printf 'run\\n' >> '$tmp/migrated'; printf 'migrate\\n' >> '$tmp/order'"
RESTART_WORKER_CMD="touch '$tmp/worker-restarted'; printf 'worker-restart\\n' >> '$tmp/order'"
CHECK_WORKER_CMD="test -f '$tmp/worker-restarted'; printf 'worker-active\\n' >> '$tmp/order'"
RESTART_API_CMD="touch '$tmp/api-restarted'; printf 'api-restart\\n' >> '$tmp/order'"
CHECK_API_CMD="test -f '$tmp/api-restarted'; printf 'api-active\\n' >> '$tmp/order'"
run_deploy
rc=$?
[ "$rc" -eq 0 ] || fail "expected exit 0 on a successful migration, got $rc"
assert_file "$tmp/worker-restarted"
assert_file "$tmp/api-restarted"
[ "$(wc -l < "$tmp/migrated" | tr -d ' ')" = "1" ] || fail "migration did not run exactly once"
expected_order="$(printf 'install\nmigrate\nworker-restart\nworker-active\napi-restart\napi-active')"
[ "$(cat "$tmp/order")" = "$expected_order" ] || fail "deployment steps ran out of order"
echo "PASS  successful migration starts and checks worker + API (exit=$rc)"

# ── Case 3: worker starts but is not active → deployment fails; API untouched ─
rm -f "$tmp/migrated" "$tmp/worker-restarted" "$tmp/api-restarted"
INSTALL_CMD="true"
MIGRATE_CMD="printf 'run\\n' >> '$tmp/migrated'"
RESTART_WORKER_CMD="touch '$tmp/worker-restarted'"
CHECK_WORKER_CMD="false"
RESTART_API_CMD="touch '$tmp/api-restarted'"
CHECK_API_CMD="true"
run_deploy
rc=$?
[ "$rc" -ne 0 ] || fail "expected worker startup failure to fail deployment"
assert_file "$tmp/worker-restarted"
assert_absent "$tmp/api-restarted"
[ "$(wc -l < "$tmp/migrated" | tr -d ' ')" = "1" ] || fail "migration did not run exactly once"
echo "PASS  worker startup failure fails deployment before API restart (exit=$rc)"

# ── Static service-contract checks ───────────────────────────────────────────
api_unit="$here/../deploy/systemd/wordpress-manager-api.service"
worker_unit="$here/../deploy/systemd/wordpress-manager-worker.service"
grep -Fq "ExecStart=/usr/bin/env node dist/index.js" "$api_unit" || fail "API unit command mismatch"
grep -Fq "ExecStart=/usr/bin/env node dist/worker.js" "$worker_unit" || fail "worker unit command mismatch"
grep -Fq "Restart=on-failure" "$worker_unit" || fail "worker automatic restart is not configured"
grep -Fq "KillSignal=SIGTERM" "$worker_unit" || fail "worker SIGTERM is not configured"
grep -Fq "SyslogIdentifier=wordpress-manager-api" "$api_unit" || fail "API log identifier missing"
grep -Fq "SyslogIdentifier=wordpress-manager-worker" "$worker_unit" || fail "worker log identifier missing"
grep -Fq "EnvironmentFile=/var/www/wordpress-manager/api/.env" "$api_unit" || \
  fail "API validated environment file missing"
grep -Fq "EnvironmentFile=/var/www/wordpress-manager/api/.env" "$worker_unit" || \
  fail "worker must share the API validated environment file"
if grep -Eq 'ListenStream|PORT=' "$worker_unit"; then
  fail "worker unit must not expose an HTTP port"
fi
echo "PASS  systemd units enforce commands, restart, SIGTERM, shared env, and separate logs"

echo "ALL PASS"
