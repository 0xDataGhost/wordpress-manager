#!/usr/bin/env bash
#
# Executable proof for the deploy migration gate (P0.3): a FAILING migration
# must prevent the API restart, and a SUCCESSFUL one must proceed to it.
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

# ── Case 1: migration FAILS → restart must NOT run, script must exit non-zero ──
rm -f "$tmp/restarted"
APP_DIR="$tmp" INSTALL_CMD="true" MIGRATE_CMD="exit 1" RESTART_CMD="touch '$tmp/restarted'" \
  bash "$script" >/dev/null 2>&1
rc=$?
[ "$rc" -ne 0 ] || fail "expected non-zero exit when the migration fails, got $rc"
[ ! -f "$tmp/restarted" ] || fail "restart ran despite a failed migration"
echo "PASS  migration failure aborts before restart (exit=$rc, restart NOT run)"

# ── Case 2: migration SUCCEEDS → restart runs, script exits 0 ─────────────────
rm -f "$tmp/restarted"
APP_DIR="$tmp" INSTALL_CMD="true" MIGRATE_CMD="true" RESTART_CMD="touch '$tmp/restarted'" \
  bash "$script" >/dev/null 2>&1
rc=$?
[ "$rc" -eq 0 ] || fail "expected exit 0 on a successful migration, got $rc"
[ -f "$tmp/restarted" ] || fail "restart did not run after a successful migration"
echo "PASS  successful migration proceeds to restart (exit=$rc, restart run)"

echo "ALL PASS"
