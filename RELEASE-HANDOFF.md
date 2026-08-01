# Release Candidate Handoff

Verified 2026-08-01 against the current working tree on
`codex/b1-sync-page-limit`. This is the authoritative release handoff. Detailed
engineering history remains in `CODEX-HANDOFF.md`; current code and this file
take precedence over older readiness reports.

## 1. Verdict

**CONDITIONAL_GO** for a release candidate inside the supported envelope below.

All verified supported core journeys pass and no verified `RELEASE_BLOCKER`
remains after the dashboard coupon-edit fix in this working tree. Promotion is
conditional on:

1. committing the coupon fix and this handoff without amending or squashing B1;
2. obtaining green CI for those exact commits;
3. taking a verified pre-deploy backup and recording the previous release SHA;
4. accepting the documented single-writer and sync-size limitations; and
5. separately approving the production deployment.

The B1 baseline is commit
`ea80156db215aa473837ccc886b00c7d8811fcc3` (`fix(sync): fail closed on
oversized pulls`). The coupon blocker fix and handoff documentation are
currently uncommitted, so the final promotion SHA does not exist yet. Do not
label `ea80156` alone as containing the coupon fix or this handoff.

## 2. Version inventory

| Component | Version / revision |
|---|---|
| Branch | `codex/b1-sync-page-limit` (no upstream configured) |
| B1 baseline | `ea80156db215aa473837ccc886b00c7d8811fcc3` |
| API | `@saas/api` 1.0.0 |
| Dashboard | `@saas/dashboard` 1.0.0 |
| Connector | 1.0.1 |
| Database schema | 29 migrations, `0000` through `0028` |
| CI Node.js | 22 for build/deploy; 20 for WooCommerce E2E |
| Verified local Node/npm | Node 25.9.0 / npm 11.12.1 |
| Disposable services | PostgreSQL 16 / Redis 7 |
| WooCommerce E2E | WordPress 7.0.2 / WooCommerce 10.9.4 |

## 3. Supported capabilities

The following release-candidate capabilities were runtime verified:

- production-style API configuration validation and fail-fast dependency checks;
- fresh database migration, RBAC seed, operator registration, login, and an
  authenticated production dashboard build;
- API and BullMQ WP-command worker startup against PostgreSQL and Redis;
- WordPress connector installation/activation, key generation, connection,
  verification, capability discovery, disconnect, and reconnect;
- explicit connector and dashboard syncs inside the supported page limit;
- product publish from SaaS to WooCommerce and product update from WooCommerce
  to SaaS;
- WooCommerce order ingestion plus SaaS order-status and order-note commands;
- coupon create from SaaS to WooCommerce and coupon update from WooCommerce to
  SaaS; the dashboard edit form now preserves existing minimum/maximum spend
  limits, with a regression test at its request boundary;
- record-only refund creation, exact decimal handling, and duplicate prevention;
- HMAC rejection of missing, invalid, stale, and body-modified signatures in
  both directions;
- stable idempotency/fingerprint behavior: identical retry performs one external
  action and key reuse with a changed payload returns 409; and
- automatic recovery of WP commands after a temporary WordPress outage, with
  one external action.

Not release-qualified: live payment-gateway movement, general large-store sync,
variable-product/media flows, deletion reconciliation, concurrent dual-writer
editing, and customer/review/shipping/tax/gateway configuration writes against a
real store. Do not present those as verified release capabilities.

## 4. Supported sync scale

An entity is supported only when the connector-reported page count is less than
or equal to the configured `SYNC_MAX_PAGES`. Defaults are:

- `SYNC_PAGE_SIZE=50`
- `SYNC_MAX_PAGES=200`
- nominal default envelope: at most 10,000 rows per entity

Changing the cap up to the schema maximum of 1,000 is configurable but was not
scale/soak tested and is not a substitute for asynchronous resumable sync.

When the connector reports more pages than the configured limit, the API
returns HTTP 503 with code `SYNC_PAGE_LIMIT_EXCEEDED` and only `entity`,
`reportedTotalPages`, and `configuredLimit` details. The job is `failed`, the
oversized entity is not upserted, and `lastSyncAt` does not advance. A full sync
is not atomic: entities completed before a later oversized entity remain
committed and their partial counts remain recorded. Clients must not retry this
non-transient error automatically.

## 5. Finding classification

### RELEASE_BLOCKER

| Finding | Status and evidence |
|---|---|
| Dashboard coupon edit cleared existing minimum/maximum spend restrictions while reporting success | **RESOLVED in the current working tree.** The form now hydrates both fields from the mirrored restriction bag and a component regression proves the update request preserves both values. No API, connector, migration, auth, queue, refund, or production change was required. |

No other verified release blocker remains inside the supported envelope.

### KNOWN_LIMITATION

| Trigger | User-visible behavior | Operational workaround | Future task |
|---|---|---|---|
| An entity reports more than `SYNC_MAX_PAGES` | Explicit 503 `SYNC_PAGE_LIMIT_EXCEEDED`; failed job; no `lastSyncAt` advance | Do not retry. Keep the store inside the configured supported envelope or operate it in WordPress until large-store support exists. | B3 / G8: asynchronous resumable sync and checkpoints |
| API process crashes during synchronous sync | A `running` sync job can remain stale and block another sync | Escalate to an operator; inspect the tenant-scoped job and logs. Do not edit status without a backup and an approved recovery procedure. | B2: stale sync-job recovery |
| Connector webhook delivery is lost during an outage | Change is absent until another supported sync captures it | Run an under-limit manual sync after connectivity returns. | B5: durable webhook retry/replay |
| Product/order/customer/refund deletion occurs in WooCommerce | SaaS mirror may retain a stale row; only coupon deletion propagation is implemented | Treat WordPress as authoritative and reconcile the affected record operationally. | B4: deletion propagation |
| The same entity is edited concurrently in SaaS and wp-admin on a writer without an expected version | Last writer can overwrite the other edit | Enforce a single-writer operating rule: do not edit the same entity concurrently in both systems. Orders, coupons, and customers already carry mirrored versions; coverage is not universal. | B7: complete CAS coverage |
| Fresh database has migrations but no RBAC seed | First registration returns a sanitized 500 and logs that the owner role is missing | Run `npm run db:seed` once after migrations and before accepting registrations. | Automate/explicitly gate fresh-install bootstrap |
| Real non-production staging is unavailable | Disposable evidence cannot prove VPS/network/proxy behavior | Require operator health/worker/connectivity smoke after promotion and before exposing users; never use production as an unannounced test target. | A4 / G9: staging and real-store pilot |
| Password-reset email remains disabled in an environment | Forgot-password fails closed with typed 503 and creates no token/email side effect | Use the established account-support procedure; enable only with real SMTP and required env values. | Durable email delivery |
| Full dependency audit includes dev tooling; dashboard production audit includes React Router moderate advisories | CI warns but production HIGH+ gates pass | Do not run untrusted sites against dev servers; constrain navigation inputs; schedule major upgrades separately. | React Router 7, Vite/eslint/drizzle-kit upgrades |
| Deployment has no automated pre-migration backup gate | A careless release can begin without a new verified backup | Make backup verification an explicit manual promotion condition. | G2: automated backup/rollback gate |

### BACKLOG

These do not block the supported envelope and must not be started as part of
this release task.

- **P1:** sync reconciliation depth, complete CAS coverage, webhook replay,
  deletion propagation, worker/dead-command monitoring, durable notifications,
  digital-code expiry/concurrency hardening, and a real staging pilot.
- **P2:** resumable checkpoints, full recovery UX parity, refresh-token cookie
  migration, top-level dashboard ErrorBoundary, CSP hosting policy, load/soak
  testing, and dependency major upgrades.
- **P3:** lower-risk health-response redaction and remaining audit usability or
  maintenance items.

## 6. Environment inventory

Never commit values. Generate secrets outside Git with
`cd apps/api && npm run secrets:generate`.

| Service | Variables |
|---|---|
| API required | `NODE_ENV`, `HOST`, `PORT`, `API_PREFIX`, `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CORS_ORIGIN`, `PASSWORD_RESET_HASH_KEY` in production |
| API connector/sync | `CONNECTOR_ENCRYPTION_KEY`, `WP_HTTP_TIMEOUT_MS`, `SYNC_PAGE_SIZE`, `SYNC_MAX_PAGES` |
| API auth/runtime | `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `BCRYPT_ROUNDS`, `AUTH_RATE_LIMIT_*`, `DB_*`, `SHUTDOWN_TIMEOUT_MS`, `LOG_LEVEL` |
| Optional digital/portal | `DIGITAL_CODE_ENCRYPTION_KEY`, `DIGITAL_CODE_HASH_KEY`, `DIGITAL_CODE_*`, `CUSTOMER_TOKEN_HASH_KEY`, `CUSTOMER_LINK_*`, `CUSTOMER_ACCESS_*`, `PUBLIC_APP_URL` |
| Optional email | `PASSWORD_RESET_EMAIL_ENABLED`, `PASSWORD_RESET_TOKEN_TTL_MINUTES`, `PASSWORD_RESET_RATE_LIMIT_MAX`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` |
| Optional AI/dashboard | `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL`, `AI_REQUEST_TIMEOUT_MS`, `DASHBOARD_CACHE_TTL_SECONDS`, `DASHBOARD_LOW_STOCK_THRESHOLD` |
| Worker | All shared API env needed for DB/Redis/config validation, especially `CONNECTOR_ENCRYPTION_KEY`, plus `WP_COMMAND_QUEUE_CONCURRENCY`, `WP_COMMAND_MAX_ATTEMPTS`, `WP_COMMAND_RETRY_BASE_MS`, `WP_COMMAND_RETRY_MAX_MS`, `WP_COMMAND_RETRY_JITTER_RATIO`, `WP_COMMAND_SWEEP_INTERVAL_MS`, `WP_COMMAND_STALE_SENDING_MS`, `WP_COMMAND_SWEEP_BATCH` |
| Dashboard build | `VITE_API_URL` |
| Connector configuration | Stored in WordPress options, not process env: SaaS API URL and the one-time connector key |

Production guards require an explicit non-wildcard `CORS_ORIGIN`, a dedicated
`PASSWORD_RESET_HASH_KEY`, paired digital keys, paired SMTP username/password,
and `SMTP_HOST` plus `SMTP_FROM` when reset email is enabled.

## 7. Database procedure

For a fresh or upgraded disposable/staging environment:

```bash
cd apps/api
npm ci
npm run db:migrate
npm run db:seed
```

`db:migrate` must finish before either long-lived process restarts. The journal
applies 29 entries through `0028`. The current B1 and coupon fix add no migration.
`db:seed` creates/updates 55 permissions and eight system roles and is required
before first registration on a fresh database. The production deploy script
runs `npm ci --omit=dev`, then `node -r dotenv/config dist/db/migrate.js`, then
restarts/checks worker before API. Do not add a second concurrent migration path.

## 8. Start, restart, and health commands

Development/local commands:

```bash
cd apps/api && npm run dev
cd apps/api && npm run worker
cd apps/dashboard && npm run dev
```

Production artifact commands are `node dist/index.js` and
`node dist/worker.js`. On the documented VPS:

```bash
sudo systemctl restart wordpress-manager-worker.service
systemctl is-active wordpress-manager-worker.service
sudo systemctl restart wordpress-manager-api.service
systemctl is-active wordpress-manager-api.service
journalctl -u wordpress-manager-worker.service -n 100 --no-pager
journalctl -u wordpress-manager-api.service -n 100 --no-pager
curl -fsS https://<api-host>/health/live
curl -fsS https://<api-host>/health
```

Expected: both HTTP endpoints return 200, `/health` reports database, Redis, and
queue `up`, and worker logs `WP command worker started`. The worker intentionally
has no HTTP endpoint.

The repeatable full smoke is:

```bash
bash tests/e2e/woocommerce/run.sh
```

It must report `pass=69 fail=0 skip=0`,
`ENFORCED_AND_NEGATIVE_TESTED`, and cleanup counts of zero.

## 9. Connector installation and connection

1. Install `plugins/wordpress-connector` in the target WordPress plugin
   directory or upload its release archive.
2. Activate **SaaS Connector** while WooCommerce is active.
3. In the authenticated SaaS Connection page, generate a connector key. It is
   shown once; do not paste it into tickets or logs.
4. In WordPress connector settings, enter the public HTTPS SaaS API base URL and
   key, then connect.
5. Verify connection status, WordPress/WooCommerce versions, and capabilities.
6. Run an under-limit explicit sync and confirm its completed job/counts.
7. Test disconnect/reconnect with a newly generated key when rotating access.

If verification fails, check TLS/DNS, clock skew (HMAC window is ±300 seconds),
the API base path, connector version, and whether the key belongs to the
authenticated store. Never weaken HMAC or copy a key from another tenant.

## 10. Backup and rollback

Before promotion, record the current production commit/artifact identifiers and
take a provider snapshot or PostgreSQL custom-format backup using the existing
secured database credentials. Store it outside the application directory and
verify it can be listed (for example, `pg_restore --list <backup-file>`). Record
the timestamp, database, checksum, and operator. Do not place the database URL
or backup in Git, CI logs, or shell history.

Rollback procedure:

1. Stop the worker so it accepts no new background commands.
2. Restore the previous known-good API `dist`, `package.json`, and lockfile;
   run `npm ci --omit=dev`.
3. Restore the previous dashboard static assets.
4. Restart and verify the previous API.
5. Restart the previous worker only if that release includes it.
6. Leave additive migrations `0027`/`0028` in place; no destructive down
   migration exists. B1 and the coupon fix add no database objects.
7. Restore the database backup only after an explicit incident decision; it can
   discard valid post-backup writes and requires coordinated downtime.

If install or migration fails before restart, neither service should restart.
The attempted artifacts may already be on disk, so restore them before any
manual restart.

## 11. Common failures and recovery

| Symptom | Recovery |
|---|---|
| Boot prints `Invalid environment variables/configuration` | Correct the named env field; do not bypass validation. |
| API/worker dependency check fails | Restore PostgreSQL/Redis connectivity, then restart and check logs/health. |
| First registration reports internal error and logs missing owner role | Run `npm run db:seed`, then retry registration. |
| Worker inactive or commands accumulate | Restart/check the worker and Redis; inspect `failed`/`dead` commands before manual retry. |
| WordPress command returns 503 with `recoveryScheduled=true` | Do not create a new idempotency key. Restore WordPress; worker should complete the persisted command once. |
| `SYNC_PAGE_LIMIT_EXCEEDED` | Do not retry; job is intentionally failed. Operate within the supported cap. |
| Sync remains `running` after an API crash | Escalate for tenant-scoped inspection; there is no automatic stale-sync recovery yet. |
| HMAC 401 | Correct key, exact body signing, clock skew, and timestamp; never disable verification. |
| Migration command fails | Neither service should restart. Restore attempted disk artifacts and investigate against a disposable copy. |
| Dashboard coupon edit on a pre-fix artifact | Do not edit; deploy the regression-tested fix first or use WooCommerce as the authoritative editor. |

## 12. Verification record

| Gate | Result |
|---|---|
| API lint / typecheck / build | PASS / PASS / PASS |
| Complete API suite | **462 pass, 0 fail, 0 skipped** |
| Dashboard lint / production build | PASS / PASS |
| Dashboard suite after blocker fix | **20 pass, 0 fail** across four files |
| PHP syntax | **27 files pass** (24 connector + 3 E2E helpers) |
| Fresh database migrations | **29 applied**, latest columns verified |
| RBAC seed | **55 permissions, 8 roles** |
| Production-style API + worker boot | PASS; PostgreSQL/Redis/BullMQ checks healthy |
| `/health` / `/health/live` | HTTP 200 / HTTP 200 |
| Built dashboard browser auth | PASS: fresh registration, authentication, dashboard rendered, no browser errors |
| WooCommerce connector E2E | **69 pass, 0 fail, 0 skipped** |
| HMAC verdict | `ENFORCED_AND_NEGATIVE_TESTED` |
| E2E cleanup | 0 containers / 0 volumes / 0 networks |
| Deploy failure-gate script | 4/4 scenarios PASS plus systemd policy PASS |
| Production dependency HIGH+ audit | API: 0 vulnerabilities; Dashboard: gate PASS with two moderate React Router advisories |
| Full dependency audit | Non-blocking documented warnings: API 1 high + 4 moderate dev-tooling; Dashboard 2 high + 3 moderate/dev+router |
| Touched-file formatting | PASS |
| `git diff --check` | PASS on the current handoff worktree |

Security/tenant evidence: supported controllers derive `storeId` from `getAuth`
or `getConnector`; B1 integration asserts the job store remains the upsert scope;
the full suite includes tenant-scoped service queries. Serializers explicitly
exclude webhook payloads, WP command payload/result/idempotency/fingerprint
fields, and gateway credentials. Logger redaction covers authorization, cookies,
tokens, secrets, connector key material, digital hashes/codes, and request
fingerprints. BullMQ command jobs are regression-tested as exactly
`{ commandId }`. The E2E reports contain test names/counts/versions only.

## 13. Production status and operator actions

The operator reports that the preceding reliability and production-deployment
phase completed successfully. That production state was not independently
queried or changed during this task. B1 commit `ea80156` and the current coupon
fix/handoff changes are release-candidate work and were **not deployed** here.
No push, merge, systemd edit, migration, secret change, or undocumented
production action was performed.

Exact remaining operator actions:

1. review the coupon-fix and handoff diffs;
2. commit them after `ea80156` without altering the B1 commit;
3. push the branch and require both configured CI workflows to pass;
4. record the final commit SHA and replace the pending-SHA note in this file if
   the documentation commit is not itself the final SHA;
5. take and verify the pre-deploy backup and record the rollback artifact/SHA;
6. approve merge/deployment separately, acknowledging the known limitations;
7. after deployment, verify API health, worker active/log startup, dashboard
   login, connector status/capabilities, one under-limit sync, and the oversized
   fail-closed response; and
8. monitor failed/dead WP commands and stale sync jobs during the initial release
   window.
