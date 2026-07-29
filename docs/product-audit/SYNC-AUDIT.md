# SYNC & CONNECTOR RELIABILITY AUDIT

The write architecture is genuinely good on paper: one **command outbox** (`wp_commands`) carries every SaaS→WordPress mutation with per-store idempotency keys, an expected-version header, and echo suppression; inbound webhooks dedupe on `external_event_id` and suppress their own echoes. The problems are not in the design — they are in **what is not wired**: no background worker runs any of it, compare-and-set is never actually used, large syncs truncate silently, most deletions never propagate, and a crash mid-operation permanently wedges a store's sync. Runtime-verified: **nothing** (no live WooCommerce). Key constants: `MAX_COMMAND_ATTEMPTS=5`, `WP_HTTP_TIMEOUT_MS=20000`, `SYNC_PAGE_SIZE=50` (max 100), `SYNC_MAX_PAGES=200` (max 1000) → default hard cap ≈ **10,000 rows per entity**.

## Domain-by-domain sync matrix
"Runtime Verified" was **N** for every row at audit time (no live store). **The RV-15 E2E pass (2026-07-28) has since verified the core round-trips live** against WordPress 7.0.2 + WooCommerce 10.9.4 + connector 1.0.1: **Products** (both directions), **Orders** (create WC→SaaS; status + note SaaS→WP), **Coupons** (both directions), and a **record-only Refund** are now **Y (E2E)** — plus connect/verify, pull sync, echo suppression, compare-and-set 409, and idempotency dedup. Domains NOT exercised (**Customers, Reviews, Store settings, Shipping, Taxes, Gateways** writes, and **live-gateway** refunds) remain **N**. See WOOCOMMERCE-E2E-RESULTS.md. Never read a bare "Bidirectional"; the columns are separated deliberately.

**HMAC — enforced and negative-tested (RV-16), not merely happy-path-observed.** The round-trips above run over signed requests, but *enforcement* is proven by a reproducible harness (`npm --prefix apps/api run test:e2e:woocommerce`, 42/42, `hmacVerdict = ENFORCED_AND_NEGATIVE_TESTED`) whose negative tests reject **missing / tampered / stale(>300s) / body-modified-after-signing** signatures with **401** in **both** directions (valid → 201 SaaS→WP, 200 WP→SaaS). A within-window replay is accepted at the signature layer by design (bounded 300s freshness, **not** single-use replay prevention — duplicate side-effects are stopped by the idempotency layer). Do not restate this as "HMAC proven live" from a happy-path pass alone.

| Domain | SaaS→WP Impl | WP→SaaS Impl | Static Trace Complete | Runtime Verified | Deletion Propagation | Conflict (compare-and-set) | EV |
|--------|:--:|:--:|:--:|:--:|------|------|----|
| Products | ✅ publish/update/delete/bulk | ✅ full pull + webhooks | ✅ | ❌ | ◑ SaaS delete cmd exists but UI archive is local-only; **WP→SaaS product.deleted NOT emitted** → handler dead | ◑ header exists, publish sets **no** expectedVersion → last-write-wins | SA6-Products, SA6-04/13 |
| Orders | ✅ status/notes/refund | ✅ full pull + webhooks | ✅ | ❌ | ❌ no order.deleted either direction; WP trash not propagated | ◑ wpVersion carried; status CAS not wired | SA6-Orders |
| Refunds | ✅ create_refund + connector claim | ✅ embedded in order, upsert by wp_refund_id | ✅ | ❌ | ❌ WP refund delete fires no webhook; mirror persists | ➖ no CAS; safety via idempotency + in-flight index (key **optional**, SA6-03) | SA3-29/30/31, SA6-03 |
| Customers | ✅ customer.update | ✅ pull + webhooks (role=customer) | ✅ | ❌ | ❌ no customer.deleted either direction | ◑ no CAS observed | SA6-Customers |
| Coupons | ✅ create/update/delete | ◑ **webhook-only; no initial backfill** (`/sync/coupons` unused) | ✅ | ❌ | ✅ coupon.deleted emitted → hard-deletes mirror (only fully-wired delete) | ◑ no CAS | SA6-16, SA3-70 |
| Reviews | ✅ moderate/reply | ◑ webhook-only; no backfill (`/sync/reviews` unused) | ✅ | ❌ | ◑ hard delete not emitted; trash → review.updated status=trash | ◑ no CAS | SA6-16, SA3-89 |
| Store settings | ✅ settings.update (general/products/tax) | ◑ **live-read only** (GET, cached snapshot; no webhook/reconcile) | ✅ | ❌ | ➖ (config) — stale snapshot if WP offline | ◑ no CAS; live GET then PUT | SA4-01/03 |
| Shipping | ✅ zones/methods | ◑ live-read only | ✅ | ❌ | ◑ delete via commands S→W only; no WP→SaaS feed | ◑ no CAS | SA4-24..29 |
| Taxes | ✅ rates | ◑ live-read only | ✅ | ❌ | ◑ tax.delete_rate S→W only | ◑ no CAS | SA4-21/22 |
| Gateways | ✅ toggle/title/desc | ◑ live-read only (secrets stripped) | ✅ | ❌ | ➖ toggle only | ◑ no CAS | SA4-31/32 |
| Digital fulfillment | ◑ only `order.add_digital_note` touches WP | ◑ indirect — order webhooks drive `applyOrderDigitalSideEffects` | ✅ | ❌ | ➖ SaaS-owned; order archival doesn't cascade to codes | ➖ internal state machine; echo path skips side effects (SA6-11) | SA5-09/10, SA6-11 |

## Flows

**Initial full sync.** `runFullSync` pulls in the order customer → product → order (so orders can link to already-synced customers/products). Each entity is pulled page-by-page from the connector's `GET /sync/{entity}`. **Coupons and reviews are omitted from the full sync entirely** (`ENTITY_CONFIG` knows only product/order/customer, SA6-16) — the connector exposes `/sync/coupons` and `/sync/reviews`, but the SaaS never calls them, so pre-existing coupons/reviews appear only when their next webhook fires. There is **no automatic sync on connect** (SA1-21) — the operator must trigger it.

**Incremental sync (webhooks).** Connector hooks (`woocommerce_update_product`, `woocommerce_new_order`, `woocommerce_order_refunded`, `profile_update`, `save_post_shop_coupon`, comment transitions) build a normalized envelope and POST to `/wp/webhooks/{entity}`. Inbound: `authenticateConnector` (constant-time key check) → `verifyConnectorSignature` (HMAC over `{ts}.{rawBody}`, 300s window) → dedupe on `webhook_events(external_event_id)` → origin-command suppression → the same `upsert*FromWoo` used by full sync. This half is well-built.

**Command flow (SaaS→WP).** `runWpCommand`/`runWpCommandOrThrow` records a `wp_commands` row (`pending`→`sending`→`succeeded|conflict|failed|dead`) **before** calling `wpRequest`, sends `X-Saas-Command-Id` / `X-Saas-Idempotency-Key` / `X-Saas-Expected-Version`, normalizes the connector envelope, and persists the result. On the connector, mutating routes are wrapped by a durable idempotency table (`INSERT IGNORE` claim, replays stored 2xx, 7-day TTL); refunds use a bespoke atomic `claim_refund`. **All of this runs inline in the HTTP request** — see below.

## Retry model
- `MAX_COMMAND_ATTEMPTS = 5`, then status `dead`. **Retry is manual only** (Command Center "retry" button → `retryWpCommand`, which refuses anything not `failed`/`dead`). There is **no auto-retry scheduler** — no cron, no queue worker (SA6-07/08).
- Connector webhooks have **no retry at all**: a failed POST is only `error_log`'d under `WP_DEBUG` and is never recorded on the SaaS side (SA6-26). A lost webhook is silently lost until a human runs a full re-sync.

## Idempotency
- SaaS→WP: per-store unique `(store_id, idempotency_key)`; enqueue is idempotent (terminal rows short-circuit). Default key is a fresh UUID per call. **Refunds** pass a stable key so a timeout retry replays rather than re-charges — **but the key is `.optional()`** (SA6-03); when a client omits it, a fresh UUID is minted and the in-flight index (which only blocks `pending`/`sending`) can be bypassed in the window after the first refund succeeds → a real cross-request double-refund risk on the money path.
- Connector: durable idempotency table + refund `claim_refund` that stamps the key **before** any gateway movement and never releases the claim once money is attempted (SA3-31). This is the strongest part of the system.

## Conflict behavior (compare-and-set)
The full 409→`conflict`→`ConflictError`→UI-refresh-banner machinery exists end-to-end (SA6-04), **but no traced write path actually sets `X-Saas-Expected-Version`** — product publish, refund, and status update all omit it. **In practice every write-back is last-write-wins** and can silently clobber a concurrent wp-admin edit. The conflict UX is therefore rarely, if ever, exercised. This must be runtime-verified and the callers wired to send the version.

## Offline / plugin-disabled / WooCommerce-unavailable
- Transport failure → `{ok:false, code:0}`; a command records `failed` + best-effort notification; sync converts to a 503 (SA6-17). Writing while disconnected 503s **before** any mutation (SA3-33) — correct.
- WooCommerce inactive → the connector returns 503 on **data** routes, but `/wp/connect` does **not** require WooCommerce, so a store can "connect successfully" with an empty `wcVersion` and only fail later at first sync (SA1-29). The connection UI can show "connected" while sync is impossible.
- **Live reads fail hard when offline:** store-config reads go straight to a live GET, so the settings screens error out (or show a stale snapshot) whenever WP is unreachable.

## Reconciliation
`reconcileStore` computes `remoteCount − localCount` per domain (product/order/customer/coupon/review) and raises a `sync_drift` notification. Two defects: (1) its docstring claims it "re-pulls the domains that drifted" — **it does not**; there is no self-heal, only a notification (SA6-14); and (2) `localCount` never filters `status='archived'` despite a comment saying it does, so **any archived product produces permanent phantom drift** (SA6-15). Reconciliation is also manual-only (`POST /reconciliation/run`) with no scheduler, and it is **count-only** — no row-level diff, and **no digital-code ↔ order** reconciliation exists at all (SA5-33).

## Deletion handling
Only **coupon** deletions propagate WP→SaaS (the connector's sole delete hook, `on_post_deleted`, fires only for `shop_coupon`). Deleting or trashing a **product, order, customer, or refund** in wp-admin emits **no** webhook, so those entities remain "active" in the dashboard indefinitely (SA6-13). The SaaS even has a `product.deleted` and `review.deleted` handler that the connector can never trigger — dead branches. The only detector is reconciliation count drift, which merely notifies.

## Large-data behavior (scale)
- **Silent truncation (SA6-12):** `pullEntity` loops while `page ≤ SYNC_MAX_PAGES`. Past the cap (~10k rows) the loop simply stops and the job is marked **completed** with partial counts — no error, no `failed`, no flag. A store with >10k products/orders/customers silently mirrors only the first ~10k.
- **No cursor (SA6-24):** there is no persisted `updated_after`/checkpoint. **Every sync is a full re-pull from page 1**; there is no incremental delta and no resume — a failed sync restarts from scratch, and re-syncs re-pull the same first 10k.
- **Inline execution (SA6-08):** a full sync holds one HTTP request open across customer→product→order, each up to 200 fetches × 20s — worst case far exceeds normal proxy/LB timeouts, with no overall deadline.

## Identified state-divergence & data-integrity risks
1. **Crash/restart zombies (SA6-10, P1):** if the API dies mid-sync the `sync_jobs` row stays `running` forever and `assertNoRunningSync` blocks **all future syncs** for that store ("A sync is already running"); commands stuck in `sending`/`pending` are un-retryable and un-swept. No stale-state sweeper exists.
2. **Silent >10k truncation (SA6-12, P1).**
3. **Deletion drift (SA6-13, P1):** deleted Woo products/orders/customers never disappear from the SaaS.
4. **Optional refund key → double refund (SA6-03, P1):** money path.
5. **Last-write-wins clobber (SA6-04, P2):** CAS wired but unused; concurrent wp-admin edits silently overwritten.
6. **Phantom reconciliation drift (SA6-15, P2):** archived products always report as drifted.
7. **Variable products under-mirrored (SA6-21, P2):** order line items store the parent id with no `variation_id`; no variation storage/read — variable-product orders map to the wrong/parent product.
8. **Lossy webhooks (SA6-26, P1):** no connector retry, lost events never recorded.
9. **Stock null vs 0 ambiguity (SA6-23):** unmanaged/variable-parent stock coerces to 0.
10. **No coupon/review backfill (SA6-16):** pre-existing ones never appear until a webhook fires.

## Bottom line for the wp-admin-replacement claim
The connector is genuinely thin and the outbox/idempotency/echo design is sound — and the **RV-15 E2E pass now confirms the core round-trips actually work live** (connect, sync, product/order/coupon round-trips, record-only refund, echo suppression, compare-and-set 409, idempotency dedup, and offline-command failure + manual retry all passed against WP 7.0.2 / WC 10.9.4 / connector 1.0.1). The design is validated. What remains a **reliability** concern is the *running-system* layer, not the protocol: everything executes inline with **no workers** and **manual-only retry** (E2E-17 confirmed a command fails to 503 then must be retried by hand), there is no crash recovery, large stores truncate silently, deletions/webhooks can be lost, and the conflict guard is not engaged by the SaaS's own writers (the connector enforces it — E2E-18 — but no SaaS caller sends the version). For a store beyond a few thousand rows, or one edited in parallel from wp-admin, **state divergence is still possible**, detectable only by count-only, non-healing reconciliation. Net: **the connector integration is proven; the execution architecture (worker/scheduler, auto-retry, incremental cursor) is the outstanding work** (F-P1-16/17, F-P2-07).
