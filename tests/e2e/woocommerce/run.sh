#!/usr/bin/env bash
#
# Reproducible WooCommerce connector E2E regression harness.
#
#   Runs a fully isolated, disposable Docker stack (WordPress + WooCommerce +
#   MariaDB + the connector plugin under test + the SaaS API + Postgres + Redis),
#   drives every core connector round-trip AND explicit negative-path HMAC tests
#   in BOTH directions, emits a machine-readable report, and ALWAYS tears the
#   stack down (trap) — leaving zero containers/volumes/networks behind.
#
#   Run (from repo root):  npm --prefix apps/api run test:e2e:woocommerce
#   Run (from apps/api):   npm run test:e2e:woocommerce
#   Run (direct):          bash tests/e2e/woocommerce/run.sh
#
# Fail-closed: exits non-zero if any assertion fails or setup cannot complete.
# No committed or production credentials — all secrets are generated at runtime.
#
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

# ---- names / ports (all unique to this harness) ----------------------------
PROJECT="wpm-woo-e2e"
WPCLI="wpm-woo-e2e-wpcli"
WPC="wpm-woo-e2e-wp"
WORKERC="wpm-woo-e2e-worker"
PGC="wpm-woo-e2e-postgres"
SAAS_HOST_IN_NET="wpm-woo-e2e-api"
export WPM_E2E_WP_PORT="${WPM_E2E_WP_PORT:-8391}"
export WPM_E2E_API_PORT="${WPM_E2E_API_PORT:-4391}"
SAAS="http://127.0.0.1:${WPM_E2E_API_PORT}/api/v1"
COMPOSE=(docker compose -p "$PROJECT" -f "$HERE/docker-compose.yml")
RUNROOT="$(mktemp -d)"
REPORT_TXT="$HERE/report.txt"
REPORT_JSON="$HERE/report.json"
# Pinned, deterministic version matrix (see README). Overridable ONLY via explicit
# env — never a silent upgrade to "latest" on nightly runs.
WP_VERSION="${WPM_E2E_WORDPRESS_VERSION:-7.0.2}"
WC_VERSION="${WPM_E2E_WOOCOMMERCE_VERSION:-10.9.4}"

# Placeholder secrets so `docker compose` can always PARSE the file (the cleanup
# trap's `down` needs them) even if we abort before generating real ones below.
# These are OVERWRITTEN with strong random values before the stack is created.
export WPM_E2E_DB_ROOT_PASSWORD="${WPM_E2E_DB_ROOT_PASSWORD:-ph}"
export WPM_E2E_DB_PASSWORD="${WPM_E2E_DB_PASSWORD:-ph}"
export WPM_E2E_PG_PASSWORD="${WPM_E2E_PG_PASSWORD:-ph}"
export WPM_E2E_JWT_ACCESS_SECRET="${WPM_E2E_JWT_ACCESS_SECRET:-ph}"
export WPM_E2E_JWT_REFRESH_SECRET="${WPM_E2E_JWT_REFRESH_SECRET:-ph}"
export WPM_E2E_CONNECTOR_ENCRYPTION_KEY="${WPM_E2E_CONNECTOR_ENCRYPTION_KEY:-ph}"

# ---- result tracking -------------------------------------------------------
PASS=0; FAIL=0; SKIP=0
RESULTS_FILE="$RUNROOT/results.psv"   # status|name|detail
: > "$RESULTS_FILE"
rec(){ printf '%s|%s|%s\n' "$1" "$2" "${3:-}" >> "$RESULTS_FILE"; }
pass(){ PASS=$((PASS+1)); echo "  PASS  $1"; rec PASS "$1" "${2:-}"; }
fail(){ FAIL=$((FAIL+1)); echo "  FAIL  $1  -- ${2:-}"; rec FAIL "$1" "${2:-}"; }
skip(){ SKIP=$((SKIP+1)); echo "  SKIP  $1  -- ${2:-}"; rec SKIP "$1" "${2:-}"; }
assert_eq(){ if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "expected [$2] got [$3]"; fi; }
assert_contains(){ if printf '%s' "$3" | grep -q -- "$2"; then pass "$1"; else fail "$1" "want substring [$2] in [$3]"; fi; }

# ---- cleanup (always) ------------------------------------------------------
cleanup(){
  echo ""
  echo "=== cleanup ==="
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$RUNROOT"
  local c v n
  c=$(docker ps -a --format '{{.Names}}' 2>/dev/null | grep -c "^${PROJECT}-" || true)
  v=$(docker volume ls --format '{{.Name}}' 2>/dev/null | grep -c "^${PROJECT}" || true)
  n=$(docker network ls --format '{{.Name}}' 2>/dev/null | grep -c "^${PROJECT}-net" || true)
  echo "cleanup verified: containers=$c volumes=$v networks=$n (each MUST be 0)"
}
trap cleanup EXIT

die(){ echo "ABORT: $*" >&2; exit 2; }

# ---- helpers ---------------------------------------------------------------
gen(){ openssl rand -hex "$1" 2>/dev/null || node -e "console.log(require('crypto').randomBytes($1).toString('hex'))"; }
# run a mounted PHP file in the WP-CLI container with env operands
wpphp(){ local f="$1"; shift; local a=(); local kv; for kv in "$@"; do a+=(-e "$kv"); done
  docker exec "${a[@]}" "$WPCLI" wp eval-file "/e2e-php/$f" 2>/dev/null; }
wpcli(){ docker exec "$WPCLI" wp "$@" 2>/dev/null; }
psql_saas(){ docker exec "$PGC" psql -U postgres -d saas -At -c "$1" 2>/dev/null; }
jget(){ python3 -c "import sys,json;print(json.load(sys.stdin)$1)" 2>/dev/null; }
# HMAC-SHA256 base64 over "{ts}.{body}", key from env K (never on the command line)
hmac(){ K="$KEY" node -e "const c=require('crypto');process.stdout.write(c.createHmac('sha256',process.env.K).update(process.argv[1]+'.'+process.argv[2]).digest('base64'))" "$1" "$2"; }

# ============================================================================
echo "### WooCommerce connector E2E harness — $(date -u +%FT%TZ)"

# ---- preflight: never touch existing containers/ports ----------------------
command -v docker >/dev/null || die "docker not found"
docker info >/dev/null 2>&1 || die "docker daemon not running"
if docker ps -a --format '{{.Names}}' | grep -q "^${PROJECT}-"; then die "'${PROJECT}' containers already exist — refusing to reuse"; fi
for p in "$WPM_E2E_WP_PORT" "$WPM_E2E_API_PORT"; do
  if lsof -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then die "host port $p already in use"; fi
done

# ---- runtime secrets (generated, never committed) --------------------------
export WPM_E2E_DB_ROOT_PASSWORD; WPM_E2E_DB_ROOT_PASSWORD="$(gen 16)"
export WPM_E2E_DB_PASSWORD;      WPM_E2E_DB_PASSWORD="$(gen 16)"
export WPM_E2E_PG_PASSWORD;      WPM_E2E_PG_PASSWORD="$(gen 16)"
export WPM_E2E_JWT_ACCESS_SECRET;  WPM_E2E_JWT_ACCESS_SECRET="$(gen 32)"
export WPM_E2E_JWT_REFRESH_SECRET; WPM_E2E_JWT_REFRESH_SECRET="$(gen 32)"
export WPM_E2E_CONNECTOR_ENCRYPTION_KEY; WPM_E2E_CONNECTOR_ENCRYPTION_KEY="$(gen 32)" # 32 bytes -> AES-256
WP_ADMIN_PASS="$(gen 12)"

echo "=== bringing up the isolated stack (image pulls + npm ci can take a few minutes) ==="
"${COMPOSE[@]}" up -d || die "compose up failed"

# ---- WordPress + WooCommerce + connector setup -----------------------------
echo "=== setup: WordPress / WooCommerce / connector ==="
for i in $(seq 1 60); do docker exec "$WPCLI" test -f /var/www/html/wp-config.php 2>/dev/null && break; sleep 2; done
wpcli core install --url="http://${WPC}" --title="E2E Store" --admin_user=admin \
  --admin_password="$WP_ADMIN_PASS" --admin_email=admin@e2e.test --skip-email >/dev/null \
  || die "wp core install failed"
# Pin WP core to the tested version deterministically (base image ships an older WP;
# WooCommerce raises its WP floor over time). --force allows the explicit version jump.
# This is a PINNED move, never a silent upgrade to "latest".
wpcli core update --version="$WP_VERSION" --force >/dev/null 2>&1 || die "wp core update to $WP_VERSION failed"
wpcli core update-db >/dev/null 2>&1
if [ -n "$WC_VERSION" ]; then
  wpcli plugin install woocommerce --version="$WC_VERSION" --activate >/dev/null || die "WooCommerce $WC_VERSION install failed"
else
  # Only reachable if an operator explicitly sets WPM_E2E_WOOCOMMERCE_VERSION="" (opt-in latest).
  wpcli plugin install woocommerce --activate >/dev/null || die "WooCommerce install failed"
fi
wpcli plugin activate wordpress-connector >/dev/null || die "connector activation failed"
WP_VER="$(wpcli core version)"
WC_VER="$(docker exec "$WPCLI" wp eval 'echo defined("WC_VERSION")?WC_VERSION:"undef";' 2>/dev/null)"
CONN_VER="$(docker exec "$WPCLI" wp eval 'echo defined("SAAS_CONNECTOR_VERSION")?SAAS_CONNECTOR_VERSION:"undef";' 2>/dev/null)"
echo "versions: WordPress=$WP_VER WooCommerce=$WC_VER connector=$CONN_VER"

echo "### FLOW GROUP: boot & activation"
assert_contains "e2e01_wordpress_boots"     "." "$WP_VER"
assert_eq       "e2e02_connector_active"    "active" "$(wpcli plugin list --field=status --name=wordpress-connector 2>/dev/null | head -1)"
HEALTH="$(docker exec "$WPCLI" wp eval 'echo wp_remote_retrieve_body(wp_remote_get(home_url("/wp-json/saas/v1/health")));' 2>/dev/null)"
assert_contains "e2e03_woocommerce_active"  '"woocommerceActive":true' "$HEALTH"

# ---- SaaS API up + register + key ------------------------------------------
echo "=== setup: SaaS API + connector key ==="
HEALTH_URL="http://127.0.0.1:${WPM_E2E_API_PORT}/health/live"
for i in $(seq 1 120); do [ "$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL" 2>/dev/null)" = "200" ] && break; sleep 3; done
if [ "$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL" 2>/dev/null)" != "200" ]; then
  echo "--- api container logs (tail) ---" >&2; docker logs wpm-woo-e2e-api 2>&1 | tail -30 >&2
  die "SaaS API did not become healthy"
fi
EMAIL="e2e_$(date +%s)@example.test"
REG="$(curl -s -X POST "$SAAS/auth/register" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"E2ePassw0rd!\",\"fullName\":\"E2E\",\"storeName\":\"E2E Store\"}")"
AT="$(printf '%s' "$REG" | jget "['data']['accessToken']")"
[ -n "$AT" ] || die "SaaS registration failed"
AUTH=(-H "Authorization: Bearer $AT")
KEY="$(curl -s -X POST "$SAAS/stores/current/api-key" "${AUTH[@]}" | jget "['data']['apiKey']")"
[ -n "$KEY" ] || die "connector key generation failed"       # KEY is never printed

# configure connector (key via stdin, never on the command line) + connect
printf '{"api_url":"http://%s:8080/api/v1","api_key":"%s","status":"disconnected","store_name":"","last_checked":"","last_synced":""}' \
  "$SAAS_HOST_IN_NET" "$KEY" | docker exec -i "$WPCLI" wp option update saas_connector_settings --format=json >/dev/null 2>&1

echo "### FLOW GROUP: connect / verify / capabilities / sync"
CONNECT="$(wpphp connector-client.php OP=connect)"
assert_contains "e2e05_connect_handshake"   '"status":"connected"' "$CONNECT"
VERIFY="$(wpphp connector-client.php OP=verify)"
assert_contains "e2e06_verify"              '"valid":true' "$VERIFY"
STATUS="$(curl -s "$SAAS/wp/connection-status" "${AUTH[@]}")"
assert_contains "e2e08_status_connected"    '"status":"connected"' "$STATUS"
assert_contains "e2e08_wp_version"          "$WP_VER"  "$(printf '%s' "$STATUS" | jget "['data'].get('wpVersion','')")"
assert_contains "e2e08_wc_version"          "$WC_VER"  "$(printf '%s' "$STATUS" | jget "['data'].get('wcVersion','')")"
CAPS_N="$(printf '%s' "$STATUS" | python3 -c "import sys,json;print(len(json.load(sys.stdin)['data'].get('connectorCapabilities',[])))" 2>/dev/null)"
if [ "${CAPS_N:-0}" -ge 40 ]; then pass "e2e08_capabilities_persisted"; else fail "e2e08_capabilities_persisted" "only $CAPS_N caps"; fi
SYNC="$(wpphp connector-client.php OP=sync ENTITY=all)"
assert_contains "e2e07_initial_sync"        '"status":"completed"' "$SYNC"

# ---- products --------------------------------------------------------------
echo "### FLOW GROUP: products (SaaS->WP create, WC->SaaS update)"
PID="$(curl -s -X POST "$SAAS/products" "${AUTH[@]}" -H 'Content-Type: application/json' \
  -d '{"name":"E2E Widget","description":"e2e","price":19.99,"stockQuantity":7,"status":"active"}' | jget "['data']['id']")"
PUB="$(curl -s -X POST "$SAAS/products/$PID/publish" "${AUTH[@]}")"
WPID="$(printf '%s' "$PUB" | jget "['data']['wpProductId']")"
if [ -n "$WPID" ]; then pass "e2e09_product_publish_saas_to_wp"; else fail "e2e09_product_publish_saas_to_wp" "$PUB"; fi
assert_contains "e2e09_product_in_woocommerce" "name=E2E Widget|price=19.99|stock=7|status=publish" "$(wpphp wc.php OP=read_product WPID="$WPID")"
wpphp wc.php OP=product_update WPID="$WPID" NAME="E2E Widget UPDATED" PRICE=24.99 STOCK=3 >/dev/null
sleep 2
MIRROR="$(curl -s "$SAAS/products/$PID" "${AUTH[@]}" | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];print(str(d.get('name'))+'|'+str(d.get('price'))+'|'+str(d.get('stockQuantity')))" 2>/dev/null)"
assert_contains "e2e10_product_update_name_wc_to_saas"  "E2E Widget UPDATED" "$MIRROR"
assert_contains "e2e10_product_update_price_wc_to_saas" "24.99" "$MIRROR"
assert_contains "e2e10_product_update_stock_wc_to_saas" "|3"    "$MIRROR"

# ---- orders ----------------------------------------------------------------
echo "### FLOW GROUP: orders (WC->SaaS create, SaaS->WP status + note)"
WCORDER="$(wpphp wc.php OP=order_create WPID="$WPID" QTY=2)"
wpphp wc.php OP=order_resave OID="$WCORDER" >/dev/null   # populate totals (WC fires new_order on the empty draft)
sleep 2
SO="$(curl -s "$SAAS/orders" "${AUTH[@]}" | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];items=d if isinstance(d,list) else d.get('items',[]);print(items[0]['id'] if items else '')" 2>/dev/null)"
if [ -n "$SO" ]; then pass "e2e11_order_create_wc_to_saas"; else fail "e2e11_order_create_wc_to_saas" "no order in SaaS"; fi
assert_contains "e2e11_order_total_mirrored" "49.98" "$(curl -s "$SAAS/orders/$SO" "${AUTH[@]}" | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];o=d.get('order',d);print(o.get('total'))")"
curl -s -X PUT "$SAAS/orders/$SO/status" "${AUTH[@]}" -H 'Content-Type: application/json' -d '{"status":"completed"}' >/dev/null
sleep 1
assert_contains "e2e12_order_status_saas_to_wp" "status=completed" "$(wpphp wc.php OP=read_order OID="$WCORDER")"
curl -s -X POST "$SAAS/orders/$SO/wp-notes" "${AUTH[@]}" -H 'Content-Type: application/json' -d '{"note":"E2E note from SaaS","customerNote":false}' >/dev/null
sleep 1
assert_eq "e2e13_order_note_saas_to_wp" "1" "$(wpphp wc.php OP=notes_contains OID="$WCORDER" NEEDLE="E2E note from SaaS")"

# ---- coupons ---------------------------------------------------------------
echo "### FLOW GROUP: coupons (both directions)"
CPID="$(curl -s -X POST "$SAAS/coupons" "${AUTH[@]}" -H 'Content-Type: application/json' -d '{"code":"E2E10","discountType":"percent","amount":10}' | jget "['data']['id']")"
assert_contains "e2e14_coupon_create_saas_to_wp" "amount=10.00" "$(wpphp wc.php OP=read_coupon CODE=e2e10)"
wpphp wc.php OP=coupon_edit CODE=e2e10 AMOUNT=15 >/dev/null
sleep 2
assert_contains "e2e14_coupon_update_wc_to_saas" "15" "$(curl -s "$SAAS/coupons/$CPID" "${AUTH[@]}" | jget "['data'].get('amount')")"

# ---- refund (record-only, no gateway) --------------------------------------
echo "### FLOW GROUP: safe record-only refund"
RKEY="$(python3 -c 'import uuid;print(uuid.uuid4())')"
curl -s -X POST "$SAAS/orders/$SO/refunds" "${AUTH[@]}" -H 'Content-Type: application/json' -d "{\"amount\":\"10.00\",\"reason\":\"E2E test\",\"restockItems\":true,\"idempotencyKey\":\"$RKEY\"}" >/dev/null
sleep 1
assert_contains "e2e15_refund_record_only" "refunded=10" "$(wpphp wc.php OP=read_order OID="$WCORDER")"

# ---- echo suppression & idempotency ----------------------------------------
echo "### FLOW GROUP: echo suppression + idempotency"
ECHO_IGNORED="$(psql_saas "select count(*) from webhook_events where origin_command_id is not null and status='ignored';")"
if [ "${ECHO_IGNORED:-0}" -ge 1 ]; then pass "e2e19_echo_suppression"; else fail "e2e19_echo_suppression" "no echo-suppressed events"; fi
# idempotency: two identical connector requests with one key add exactly one note
IDEM_KEY="e2e-idem-$(gen 4)"
IDEMBODY='{"note":"idem-e2e","customerNote":false}'
ITS="$(date +%s)"; ISIG="$(hmac "$ITS" "$IDEMBODY")"
for n in 1 2; do
  docker exec -e IK="$IDEM_KEY" -e IB="$IDEMBODY" -e TS="$ITS" -e SG="$ISIG" -e KEYV="$KEY" -e OID="$WCORDER" "$WPCLI" \
    wp eval 'wp_remote_post(home_url("/wp-json/saas/v1/orders/".getenv("OID")."/notes"), array("headers"=>array("Authorization"=>"Bearer ".getenv("KEYV"),"Content-Type"=>"application/json","X-Saas-Timestamp"=>getenv("TS"),"X-Saas-Signature"=>getenv("SG"),"X-Saas-Idempotency-Key"=>getenv("IK")),"body"=>getenv("IB"),"timeout"=>20));' >/dev/null 2>&1
done
sleep 1
assert_eq "e2e20_idempotency_dedup" "1" "$(wpphp wc.php OP=notes_contains OID="$WCORDER" NEEDLE="idem-e2e")"

# ---- compare-and-set 409 ---------------------------------------------------
echo "### FLOW GROUP: compare-and-set conflict"
CAS_CODE="$(docker exec -e KEYV="$KEY" -e OID="$WCORDER" "$WPCLI" wp eval '
$body=json_encode(array("status"=>"on-hold")); $ts=(string)time();
$sig=base64_encode(hash_hmac("sha256",$ts.".".$body,getenv("KEYV"),true));
$r=wp_remote_request(home_url("/wp-json/saas/v1/orders/".getenv("OID")."/status"),array("method"=>"PUT","headers"=>array("Authorization"=>"Bearer ".getenv("KEYV"),"Content-Type"=>"application/json","X-Saas-Timestamp"=>$ts,"X-Saas-Signature"=>$sig,"X-Saas-Expected-Version"=>"1"),"body"=>$body,"timeout"=>20));
echo (int) wp_remote_retrieve_response_code($r);' 2>/dev/null)"
assert_eq "e2e18_compare_and_set_409" "409" "$CAS_CODE"

# ============================================================================
echo "### NEGATIVE HMAC — SaaS->WP (the connector must reject bad signatures)"
assert_eq "hmac_s2w_valid_accepted"     "201" "$(wpphp connector-hmac.php CASE=valid    OID="$WCORDER" | sed 's/code=//')"
assert_eq "hmac_s2w_missing_rejected"   "401" "$(wpphp connector-hmac.php CASE=missing  OID="$WCORDER" | sed 's/code=//')"
assert_eq "hmac_s2w_tampered_rejected"  "401" "$(wpphp connector-hmac.php CASE=tampered OID="$WCORDER" | sed 's/code=//')"
assert_eq "hmac_s2w_stale_rejected"     "401" "$(wpphp connector-hmac.php CASE=stale    OID="$WCORDER" | sed 's/code=//')"
assert_eq "hmac_s2w_modbody_rejected"   "401" "$(wpphp connector-hmac.php CASE=modbody  OID="$WCORDER" | sed 's/code=//')"

echo "### NEGATIVE HMAC — WP->SaaS (the SaaS must reject bad signatures)"
w2s(){ # CASE -> http code from POST /wp/verify
  local case="$1" body='{}' ts sig
  ts="$(date +%s)"
  case "$case" in
    stale) ts=$(( $(date +%s) - 600 )) ;;
  esac
  sig="$(hmac "$ts" "$body")"
  local H=(-H "Authorization: Bearer $KEY" -H "Content-Type: application/json")
  case "$case" in
    missing)  : ;;                                                   # no signature/timestamp
    tampered) H+=(-H "X-Saas-Timestamp: $ts" -H "X-Saas-Signature: bm90LXZhbGlk") ;;
    modbody)  H+=(-H "X-Saas-Timestamp: $ts" -H "X-Saas-Signature: $sig"); body='{"changed":"after signing"}' ;;
    *)        H+=(-H "X-Saas-Timestamp: $ts" -H "X-Saas-Signature: $sig") ;;
  esac
  curl -s -o /dev/null -w '%{http_code}' -X POST "$SAAS/wp/verify" "${H[@]}" --data "$body"
}
assert_eq "hmac_w2s_valid_accepted"    "200" "$(w2s valid)"
assert_eq "hmac_w2s_missing_rejected"  "401" "$(w2s missing)"
assert_eq "hmac_w2s_tampered_rejected" "401" "$(w2s tampered)"
assert_eq "hmac_w2s_stale_rejected"    "401" "$(w2s stale)"
assert_eq "hmac_w2s_modbody_rejected"  "401" "$(w2s modbody)"
# Documented guarantee: 300s FRESHNESS window, NOT single-use. A replay within the
# window is accepted at the signature layer; duplicate SIDE EFFECTS are prevented
# by the idempotency layer (e2e20), not this check. Assert the documented behavior.
R1="$(w2s valid)"; R2="$(w2s valid)"
if [ "$R1" = "200" ] && [ "$R2" = "200" ]; then pass "hmac_w2s_replay_within_window_accepted_by_design"; else fail "hmac_w2s_replay_within_window_accepted_by_design" "got $R1/$R2"; fi

# ---- disconnect / reconnect ------------------------------------------------
echo "### FLOW GROUP: disconnect / reconnect"
wpphp connector-client.php OP=disconnect >/dev/null
sleep 1
assert_eq "e2e16_disconnect" "disconnected" "$(curl -s "$SAAS/wp/connection-status" "${AUTH[@]}" | jget "['data']['status']")"
NEWKEY="$(curl -s -X POST "$SAAS/stores/current/api-key" "${AUTH[@]}" | jget "['data']['apiKey']")"
printf '{"api_url":"http://%s:8080/api/v1","api_key":"%s","status":"disconnected","store_name":"","last_checked":"","last_synced":""}' \
  "$SAAS_HOST_IN_NET" "$NEWKEY" | docker exec -i "$WPCLI" wp option update saas_connector_settings --format=json >/dev/null 2>&1
KEY="$NEWKEY"
wpphp connector-client.php OP=connect >/dev/null
sleep 1
assert_eq "e2e16_reconnect" "connected" "$(curl -s "$SAAS/wp/connection-status" "${AUTH[@]}" | jget "['data']['status']")"

# ---- WP offline during a command -> AUTOMATIC recovery (no manual retry) ----
# F-P1-16: a transient WordPress/network failure must recover on its own via the
# background worker + sweeper, NOT sit failed until an operator clicks retry.
echo "### FLOW GROUP: WP offline -> failure -> AUTOMATIC worker recovery"
assert_eq "e2e17_worker_running" "true" "$(docker inspect -f '{{.State.Running}}' "$WORKERC" 2>/dev/null)"
docker stop "$WPC" >/dev/null 2>&1
# The synchronous first attempt still fails fast, so the operator sees a 503...
OFF_CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SAAS/orders/$SO/wp-notes" "${AUTH[@]}" -H 'Content-Type: application/json' -d '{"note":"during outage auto-recover","customerNote":false}')"
assert_eq "e2e17_offline_command_fails_503" "503" "$OFF_CODE"
CMDID="$(psql_saas "select id from wp_commands where action='add_note' order by created_at desc limit 1;" | tr -d '[:space:]')"
# ...but it is recorded failed WITH an automatic retry scheduled (next_attempt_at).
assert_eq "e2e17_command_recorded_failed" "failed" "$(psql_saas "select status from wp_commands where id='$CMDID';" | tr -d '[:space:]')"
assert_eq "e2e17_auto_retry_scheduled" "t" "$(psql_saas "select next_attempt_at is not null from wp_commands where id='$CMDID';" | tr -d '[:space:]')"
ATTEMPTS_BEFORE="$(psql_saas "select attempts from wp_commands where id='$CMDID';" | tr -d '[:space:]')"
# Bring WordPress back. Crucially: NO manual Command Center retry is issued.
docker start "$WPC" >/dev/null 2>&1
for i in $(seq 1 40); do [ "$(docker exec "$WPCLI" wp eval 'echo wp_remote_retrieve_response_code(wp_remote_get(home_url("/wp-json/saas/v1/health")));' 2>/dev/null)" = "200" ] && break; sleep 2; done
# Poll (bounded) for the worker to AUTOMATICALLY recover the command to succeeded.
FINAL=""
for i in $(seq 1 45); do
  FINAL="$(psql_saas "select status from wp_commands where id='$CMDID';" | tr -d '[:space:]')"
  [ "$FINAL" = "succeeded" ] && break
  sleep 2
done
assert_eq "e2e17_auto_recovered_without_manual_retry" "succeeded" "$FINAL"
# Proof it genuinely retried in the background and finished cleanly.
assert_eq "e2e17_attempts_increased" "t" "$(psql_saas "select attempts > ${ATTEMPTS_BEFORE:-0} from wp_commands where id='$CMDID';" | tr -d '[:space:]')"
assert_eq "e2e17_completed_at_set" "t" "$(psql_saas "select completed_at is not null from wp_commands where id='$CMDID';" | tr -d '[:space:]')"
# Idempotency held across the retries: the note was applied to WooCommerce ONCE.
assert_eq "e2e17_no_duplicate_wc_action" "1" "$(wpphp wc.php OP=notes_contains OID="$WCORDER" NEEDLE="during outage auto-recover")"

# ---- user re-submit across a reload -> exactly one action (F-P1-19) ---------
# Proves the client-supplied-key contract end-to-end: a re-submit with the SAME
# key (which the dashboard's sessionStorage store keeps across a reload) reuses
# the command row; a submit with a NEW key creates a genuinely second action.
echo "### FLOW GROUP: user re-submit across reload -> exactly one action (F-P1-19)"
NEEDLE="resubmit-reload-$(python3 -c 'import uuid;print(uuid.uuid4().hex[:8])')"
KEYA="$(python3 -c 'import uuid;print(uuid.uuid4())')"
NOTE_JSON_A="{\"note\":\"$NEEDLE\",\"customerNote\":false,\"idempotencyKey\":\"$KEYA\"}"
docker stop "$WPC" >/dev/null 2>&1
# (1) Stop WordPress, (2) submit a non-idempotent create with client key KEYA.
RESP="$(curl -s -w $'\n%{http_code}' -X POST "$SAAS/orders/$SO/wp-notes" "${AUTH[@]}" -H 'Content-Type: application/json' -d "$NOTE_JSON_A")"
CODEA="$(printf '%s' "$RESP" | tail -1)"
BODYA="$(printf '%s' "$RESP" | sed '$d')"
assert_eq "e2e21_offline_create_503" "503" "$CODEA"
# (3) Confirm it is scheduled for recovery (the 503 body drives the dashboard UX).
assert_contains "e2e21_recovery_scheduled_in_response" '"recoveryScheduled":true' "$BODYA"
assert_eq "e2e21_one_command_after_first_submit" "1" "$(psql_saas "select count(*) from wp_commands where idempotency_key='$KEYA';" | tr -d '[:space:]')"
# (4) Reload the dashboard -> the sessionStorage key survives, so (5) the re-submit
# reuses KEYA. Same key + same fingerprint must NOT create a second command.
curl -s -o /dev/null -X POST "$SAAS/orders/$SO/wp-notes" "${AUTH[@]}" -H 'Content-Type: application/json' -d "$NOTE_JSON_A"
assert_eq "e2e21_still_one_command_after_reload_resubmit" "1" "$(psql_saas "select count(*) from wp_commands where idempotency_key='$KEYA';" | tr -d '[:space:]')"
# Same key + a DIFFERENT payload is rejected as a typed 409 (never a 2nd action).
CODE_REUSE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SAAS/orders/$SO/wp-notes" "${AUTH[@]}" -H 'Content-Type: application/json' -d "{\"note\":\"$NEEDLE-CHANGED\",\"customerNote\":false,\"idempotencyKey\":\"$KEYA\"}")"
assert_eq "e2e21_key_reuse_different_payload_409" "409" "$CODE_REUSE"
# (6) Restart WordPress and wait for the ONE command to auto-recover.
docker start "$WPC" >/dev/null 2>&1
for i in $(seq 1 40); do [ "$(docker exec "$WPCLI" wp eval 'echo wp_remote_retrieve_response_code(wp_remote_get(home_url("/wp-json/saas/v1/health")));' 2>/dev/null)" = "200" ] && break; sleep 2; done
FIN=""
for i in $(seq 1 45); do
  FIN="$(psql_saas "select status from wp_commands where idempotency_key='$KEYA';" | tr -d '[:space:]')"
  [ "$FIN" = "succeeded" ] && break; sleep 2
done
assert_eq "e2e21_command_auto_recovered" "succeeded" "$FIN"
# (7) Exactly ONE persisted command and exactly ONE WooCommerce action.
assert_eq "e2e21_exactly_one_command" "1" "$(psql_saas "select count(*) from wp_commands where idempotency_key='$KEYA';" | tr -d '[:space:]')"
assert_eq "e2e21_exactly_one_wc_action" "1" "$(wpphp wc.php OP=notes_contains OID="$WCORDER" NEEDLE="$NEEDLE")"
# (8) The SAME action with an explicit NEW key -> a genuinely second WC action.
KEYB="$(python3 -c 'import uuid;print(uuid.uuid4())')"
curl -s -o /dev/null -X POST "$SAAS/orders/$SO/wp-notes" "${AUTH[@]}" -H 'Content-Type: application/json' -d "{\"note\":\"$NEEDLE\",\"customerNote\":false,\"idempotencyKey\":\"$KEYB\"}"
sleep 2
assert_eq "e2e21_new_key_second_command" "1" "$(psql_saas "select count(*) from wp_commands where idempotency_key='$KEYB';" | tr -d '[:space:]')"
assert_eq "e2e21_new_key_second_wc_action" "2" "$(wpphp wc.php OP=notes_contains OID="$WCORDER" NEEDLE="$NEEDLE")"

# ---- oversized sync fails closed (B1 / F-P1-03) ---------------------------
# The API container is intentionally configured at 2 items x 2 pages. One real
# E2E product already exists; four direct fixtures take WooCommerce to 5 rows
# (3 pages) without firing connector webhooks. This proves both authenticated
# entrypoints share runFullSync/runEntitySync and never report partial success.
echo "### FLOW GROUP: oversized sync fails closed (B1)"
SYNC_LAST_BEFORE="$(psql_saas "select last_sync_at::text from store_connections limit 1;" | tr -d '[:space:]')"
PRODUCTS_BEFORE="$(psql_saas "select count(*) from products;" | tr -d '[:space:]')"
assert_eq "e2e22_seed_oversized_product_set" "seeded=4" "$(wpphp wc.php OP=seed_products COUNT=4)"

LIMIT_RESPONSE="$(curl -s -w $'\n%{http_code}' -X POST "$SAAS/sync/products" "${AUTH[@]}")"
LIMIT_CODE="$(printf '%s' "$LIMIT_RESPONSE" | tail -1)"
LIMIT_BODY="$(printf '%s' "$LIMIT_RESPONSE" | sed '$d')"
assert_eq "e2e22_dashboard_sync_fails_503" "503" "$LIMIT_CODE"
assert_contains "e2e22_typed_page_limit_error" '"code":"SYNC_PAGE_LIMIT_EXCEEDED"' "$LIMIT_BODY"
assert_contains "e2e22_error_entity_only" '"entity":"product"' "$LIMIT_BODY"
assert_contains "e2e22_error_reported_pages" '"reportedTotalPages":3' "$LIMIT_BODY"
assert_contains "e2e22_error_configured_limit" '"configuredLimit":2' "$LIMIT_BODY"
assert_eq "e2e22_dashboard_job_failed" "failed" "$(psql_saas "select status from sync_jobs order by created_at desc limit 1;" | tr -d '[:space:]')"
assert_eq "e2e22_over_cap_products_not_upserted" "$PRODUCTS_BEFORE" "$(psql_saas "select count(*) from products;" | tr -d '[:space:]')"
assert_eq "e2e22_last_sync_not_advanced" "$SYNC_LAST_BEFORE" "$(psql_saas "select last_sync_at::text from store_connections limit 1;" | tr -d '[:space:]')"

WP_LIMIT="$(wpphp connector-client.php OP=sync ENTITY=product)"
assert_contains "e2e22_wp_manual_sync_fails_503" '"code":503' "$WP_LIMIT"
assert_contains "e2e22_wp_manual_sync_surfaces_limit" 'Sync exceeds the configured page limit.' "$WP_LIMIT"
assert_eq "e2e22_wp_manual_job_failed" "failed" "$(psql_saas "select status from sync_jobs order by created_at desc limit 1;" | tr -d '[:space:]')"
assert_eq "e2e22_wp_manual_last_sync_not_advanced" "$SYNC_LAST_BEFORE" "$(psql_saas "select last_sync_at::text from store_connections limit 1;" | tr -d '[:space:]')"

# ============================================================================
# ---- report ----------------------------------------------------------------
TOTAL=$((PASS+FAIL+SKIP))
# HMAC verdict: enforced only if ALL rejection tests passed
NEG_FAILS="$(grep -E '^FAIL\|hmac_' "$RESULTS_FILE" | wc -l | tr -d ' ')"
if [ "$NEG_FAILS" = "0" ]; then HMAC_VERDICT="ENFORCED_AND_NEGATIVE_TESTED"; else HMAC_VERDICT="HAPPY_PATH_ONLY"; fi

{
  echo "# WooCommerce connector E2E report — $(date -u +%FT%TZ)"
  echo "versions: WordPress=$WP_VER WooCommerce=$WC_VER connector=$CONN_VER"
  echo "totals: pass=$PASS fail=$FAIL skip=$SKIP total=$TOTAL"
  echo "hmac_verdict: $HMAC_VERDICT"
  echo ""
  sed 's/|/  /g' "$RESULTS_FILE"
} > "$REPORT_TXT"

python3 - "$RESULTS_FILE" "$REPORT_JSON" "$PASS" "$FAIL" "$SKIP" "$WP_VER" "$WC_VER" "$CONN_VER" "$HMAC_VERDICT" <<'PY'
import sys,json,datetime
res, out, p, f, s, wp, wc, cn, hv = sys.argv[1:10]
tests=[]
for line in open(res):
    line=line.rstrip("\n")
    if not line: continue
    st,name,detail=(line.split("|",2)+["",""])[:3]
    tests.append({"test":name,"status":st,"detail":detail})
json.dump({
  "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
  "versions": {"wordpress":wp,"woocommerce":wc,"connector":cn},
  "summary": {"pass":int(p),"fail":int(f),"skip":int(s),"total":len(tests)},
  "hmacVerdict": hv,
  "tests": tests,
}, open(out,"w"), indent=2)
PY

echo ""
echo "=========================================================="
echo "  E2E SUMMARY: pass=$PASS fail=$FAIL skip=$SKIP total=$TOTAL"
echo "  HMAC verdict: $HMAC_VERDICT"
echo "  reports: $REPORT_TXT , $REPORT_JSON"
echo "=========================================================="

# Fail-closed
[ "$FAIL" -eq 0 ] || exit 1
exit 0
