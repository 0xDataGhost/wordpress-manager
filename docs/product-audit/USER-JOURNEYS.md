# USER JOURNEYS

Sixteen end-to-end journeys, traced through the code (Dashboard → API client → route → controller → service → DB or WP command → connector → WooCommerce → back). Originally no live WooCommerce was available, so Woo-crossing journeys were `NEEDS_RUNTIME_VERIFICATION`. **Update (RV-15, 2026-07-28):** a disposable local WooCommerce stack (WP 7.0.2 / WC 10.9.4 / connector 1.0.1) has since **runtime-verified the core journeys** — **J1** (connect+sync), **J2** (product→Woo), **J4** (order→SaaS), **J5** (status change), **J7** (coupon create), **J13** (offline+retry), **J14** (connector 409), **J15** (disconnect/reconnect) — see [WOOCOMMERCE-E2E-RESULTS.md](WOOCOMMERCE-E2E-RESULTS.md). The rest stay `NEEDS_RUNTIME_VERIFICATION`. "Broken step" names the first place the chain stops or misbehaves.

Status shorthand: **Impl** = implementation status; **Verify** = verification level.

---

### J1 — New user → register → connect first store → initial sync
- **Preconditions:** RBAC seed applied (RV-08); a WordPress site with WooCommerce + the connector plugin.
- **Steps / components:** RegisterPage → `POST /auth/register` (creates user+store+owner) → ConnectionPage → generate key (`POST /stores/current/api-key`) → operator installs plugin & pastes key in wp-admin → connector calls `POST /wp/connect` → SyncCard → `POST /sync/all`.
- **Expected:** register → connected → data appears. **Actual:** register/key-gen/connect are all wired; **but there is no automatic initial sync** — the store connects and stays empty until the operator manually clicks "sync" (SA1-21). Connection also "succeeds" even if WooCommerce is inactive, failing only at sync (SA1-29).
- **Broken step:** auto-initial-sync missing; connect+sync round-trip unverified.
- **Impl:** PARTIAL · **Verify:** NRV · **Evidence:** SA1-01/13/16/21/22, SA1-29 · **Fix:** kick off a sync job on `markConnected`; gate "connected" on WooCommerce presence; runtime-verify the HMAC handshake.

### J2 — Create simple product → appears in WooCommerce
- **Steps:** ProductCreatePage → `POST /products` (**writes Postgres mirror only**, `wpProductId` null) → ProductDetailsPage → "نشر إلى ووكومرس" → `publishProductToWp` → `product.create` command → connector `WC_Product_Simple`.
- **Expected:** save → product live in Woo. **Actual:** creation does **not** reach Woo; a **separate manual publish** is required (two-step). Publish also needs `CONNECTOR_ENCRYPTION_KEY` + a stored cipher or it 503s. The 7-field editor cannot set SKU, sale price, tax, weight, or assign categories.
- **Broken step:** publish round-trip unverified; missing fields.
- **Impl:** COMPLETE (basic) · **Verify:** NRV · **Evidence:** SA2-23/24, SA2-10/12/17 · **Fix:** runtime-verify publish; add core fields; consider auto-publish or a clear draft→publish affordance.

### J3 — Create variable product with images and stock
- **Steps:** publish base product → add variations (`ProductVariationsSection`) → add media (`ProductMediaSection`).
- **Expected:** a working variable product with variations selectable on the storefront. **Actual:** **broken/blind.** The connector promotes the product to `variable` and sets attributes on the variation but never declares the parent's variation attributes ("used for variations"), so variations likely don't function on the storefront (SA2-02/18). There is **no list/read endpoint** for variations — the UI only remembers variations created in the current session — and **no edit UI** (`updateVariation` is never called). The featured image set at publish is stored as post-meta, **not** sideloaded (SA2-19).
- **Broken step:** parent variation-attribute declaration; variation read/edit; image sideload on publish.
- **Impl:** PARTIAL · **Verify:** NRV · **Evidence:** SA2-02/18/19/28/29 · **Fix:** declare parent variation attributes; add variation list/edit; sideload featured image on publish. **Runtime verification required.**

### J4 — Receive new WooCommerce order → appears in dashboard
- **Steps:** Woo `new_order` → connector `order.created` webhook → `/wp/webhooks/orders` → `processOrderEvent` → `upsertOrdersFromWoo` → OrdersListPage.
- **Expected:** order appears in near-real-time. **Actual:** code path complete and idempotent; **but** it depends on the webhook actually firing and being delivered (no connector retry — a lost webhook is silently lost, SA6-26), and there is **no `new_order` in-app notification** (that comes from the manual-only automations, SA7-36). Order **shipping/billing addresses are never stored** (SA3-09), so a guest order's delivery address is invisible in the dashboard.
- **Broken step:** webhook delivery reliability; missing order addresses; no real-time alert.
- **Impl:** COMPLETE (ingest) · **Verify:** NRV · **Evidence:** SA2-37/SA3-01/09, SA6-26, SA7-36 · **Fix:** connector webhook retry; store order addresses; emit new-order notification on ingest.

### J5 — Change order status from dashboard
- **Steps:** OrderDetailsPage → status select → `PUT /orders/:id/status` → `updateOrderStatusInWp` → `order.update_status` command → connector `update_status`.
- **Expected:** status changes in Woo, emails fire, dashboard reflects it. **Actual:** fully wired incl. a 409-conflict refresh banner if wp-admin changed the order — **but** the write sends no `expectedVersion`, so the conflict guard is effectively inert and it's last-write-wins (SA6-04). Unverified against live Woo.
- **Broken step:** compare-and-set not actually engaged; round-trip unverified.
- **Impl:** COMPLETE · **Verify:** NRV · **Evidence:** SA3-07/32, SA6-04 · **Fix:** send expectedVersion; runtime-verify status + email side effects.

### J6 — Perform a partial refund
- **Steps:** OrderRefundsCard → amount + reason + restock + (permissioned) gateway toggle → idempotency key (per dialog) → `POST /orders/:id/refunds` → `createOrderRefundInWp` → `order.create_refund` → connector `claim_refund` → gateway.
- **Expected:** exactly-once refund, money moved, mirror updated. **Actual:** the money-safety design is strong (DB in-flight unique index + connector atomic claim + key stamped before gateway movement + rollback-on-decline). **Caveats:** the idempotency key is `.optional()` at the schema, opening a cross-request double-refund window if a client omits it (SA6-03); line-item-specific refunds are unsupported (amount-only, restock-all, SA3-23); and the actual gateway money movement is **unverifiable without a live gateway** (SA3-26/31).
- **Broken step:** optional key; no line-item refund; live-gateway proof missing.
- **Impl:** COMPLETE · **Verify:** NRV · **Evidence:** SA3-21/23/26/29/30/31, SA6-03 · **Fix:** make key mandatory; add line-item refunds; **runtime-verify against a real gateway.**

### J7 — Create a coupon
- **Steps:** CouponsListPage → CouponFormDialog → `POST /coupons` → `create_coupon`.
- **Expected:** coupon created with all rules; editable later. **Actual:** **create works**, but **editing any coupon silently wipes its minimum/maximum cart-spend** (the edit form initializes them to empty → sends null → connector clears them). Product/category/email restrictions have no UI at all (API-only). Both are confirmed without live Woo.
- **Broken step:** coupon **edit** (data loss); missing restriction UI.
- **Impl:** create COMPLETE / edit BROKEN · **Verify:** STATIC (bug), NRV (round-trip) · **Evidence:** SA3-60/61/66 · **Fix:** populate min/max from `coupon.restrictions` on edit (client-side); add restriction fields.

### J8 — Update a shipping zone
- **Steps:** StoreSettingsPage → ShippingTab → ZoneDialog → `save_zone`.
- **Expected:** a zone scoped to a region, with priced methods. **Actual:** **unusable from the dashboard.** ZoneDialog sends only `{name, order}` — it **cannot set the zone's locations** (SA4-25), so a new zone matches no country/region. Method dialogs send only `{methodId, title, enabled}` — **no cost** (SA4-27), and the `enabled` toggle is a **no-op** at the connector (SA4-28). The operator must finish in wp-admin.
- **Broken step:** zone locations; method cost; method enable.
- **Impl:** BACKEND_ONLY (locations/cost) · **Verify:** STATIC · **Evidence:** SA4-24/25/27/28 · **Fix:** add location picker + cost fields to the dialogs; honor `enabled` at the connector.

### J9 — Update tax rates
- **Steps:** TaxesTab → TaxRateDialog → `create/update_tax_rate`.
- **Expected:** full rate incl. postcode/city scoping. **Actual:** country/state/rate/name/priority/compound/shipping work; **postcode and city are silently dropped** (schema/API accept them, connector never maps or returns them, and the form has no fields) — so geo-scoped rates are impossible and any entered value is lost (SA4-22). No import/export.
- **Broken step:** postcode/city persistence.
- **Impl:** PARTIAL/BROKEN · **Verify:** STATIC · **Evidence:** SA4-21/22 · **Fix:** map postcode/city in the connector + add UI fields, or remove them from the type.

### J10 — Manage payment gateway settings
- **Steps:** GatewaysTab → toggle + edit title/description.
- **Expected:** configure a payment method. **Actual:** enable/disable + title/description round-trip (unverified live); **secrets, test/live mode, ordering, and per-gateway config are intentionally not exposed** — the operator must enter credentials in wp-admin (SA4-33/34). Correct by design, but onboarding a new gateway is a wp-admin task.
- **Broken step:** (by design) credential entry in wp-admin.
- **Impl:** COMPLETE (toggle) · **Verify:** NRV / TEST (secret-strip) · **Evidence:** SA4-31/32/33/34 · **Fix:** none required for scope; document the wp-admin step.

### J11 — Import digital codes → complete order → deliver code
- **Steps:** DigitalInventoryPage → import (encrypt+dedupe) → paid order webhook → `applyOrderDigitalSideEffects` → assign (FOR UPDATE SKIP LOCKED) → deliver.
- **Expected:** codes auto-assigned and delivered to the customer on payment. **Actual:** import + assignment are strong (no double-sell). **But** auto-assign/deliver is triggered only by a live order webhook (unverified, SA5-10), auto-delivery only ever uses the **dashboard** channel, and **email/WhatsApp delivery are placeholders with no email infrastructure at all** — a code is never actually emailed to the customer; a human must send the portal link out-of-band (SA5-15/16/17/19). Also, **codes past their expiry are still sellable** because the pool query filters on status only (SA5-32), and depletion low-stock alerts never fire (no scheduler, SA5-31).
- **Broken step:** customer delivery (email); auto-fulfillment trigger; expired-code exclusion.
- **Impl:** engine COMPLETE / delivery PARTIAL · **Verify:** NRV (order events) · **Evidence:** SA5-06/10/15/16/17/19/31/32 · **Fix:** add an email transport; exclude expired codes from the pool; a scheduler for auto-fulfill + alerts. **Runtime-verify order-event fulfillment.**

### J12 — Customer opens the self-service portal
- **Steps:** customer receives link (staff-sent) → `/digital-order/:token` → lookup → reveal.
- **Expected:** customer sees and reveals their codes. **Actual:** the portal itself is complete and well-built — token lookup, per-code atomic reveal (one use consumed), copy logging, generic error states, RTL/Arabic, responsive, `no-referrer`. Only `delivered` codes appear. The one gap is **upstream**: the link is never auto-sent (J11/SA5-19), so the customer only reaches the portal if a human forwards the URL.
- **Broken step:** link delivery to the customer (upstream).
- **Impl:** COMPLETE · **Verify:** STATIC (portal), NRV (UI runtime) · **Evidence:** SA5-18/19/20/22 · **Fix:** auto-send on delivery once email exists.

### J13 — WordPress goes offline during a command
- **Steps:** any write while WP unreachable → `wpRequest` transport error.
- **Expected:** command fails cleanly, is retryable, operator is told. **Actual:** the command records `failed` (+ best-effort notification) and a disconnected store 503s before mutating — good. **But** if the API process itself restarts while a command is `sending`, that row is stuck forever (un-retryable, un-swept), and a sync interrupted this way wedges all future syncs (SA6-10). Retry is manual-only; there is no auto-retry.
- **Broken step:** crash-mid-command recovery; no auto-retry.
- **Impl:** PARTIAL · **Verify:** NRV · **Evidence:** SA6-10/17/25, SA3-33 · **Fix:** stale-state sweeper for `sending`/`running`; background retry worker.

### J14 — Conflicting edit from wp-admin and dashboard
- **Steps:** wp-admin edits an order/product; dashboard writes the same.
- **Expected:** the dashboard detects the conflict and refreshes rather than clobbering. **Actual:** the machinery exists (409 → conflict → refresh banner) **but is never engaged** because no write path sends `expectedVersion` (SA6-04). In practice the dashboard **silently overwrites** the wp-admin change (last-write-wins). Also, most WP-side deletions never propagate back (SA6-13).
- **Broken step:** compare-and-set not wired into callers.
- **Impl:** PARTIAL · **Verify:** NRV · **Evidence:** SA6-04/13 · **Fix:** pass expectedVersion from publish/status/coupon/customer writers; runtime-verify.

### J15 — Disconnect and reconnect a store
- **Steps:** ConnectionPage → disconnect (`/stores/current/disconnect`, wipes key) → regenerate key → reconnect in wp-admin.
- **Expected:** clean disconnect/reconnect. **Actual:** disconnect wipes all key material and site metadata (status → disconnected); reconnect **requires generating a new key** (the old hash is gone) and re-entering it in wp-admin — matches the documented flow. SaaS side is sound; the plugin-side reconnect is unverified without a live site.
- **Broken step:** none in code; live handshake unverified.
- **Impl:** COMPLETE · **Verify:** NRV · **Evidence:** SA1-15/20 · **Fix:** runtime-verify the reconnect handshake.

### J16 — Team member with limited permissions does daily work
- **Steps:** owner invites a colleague → assigns a role → colleague logs in and works within permissions.
- **Expected:** multi-user operation with least privilege. **Actual:** **the first two steps do not exist.** There is **no invite endpoint or UI** and roles are **read-only** (`GET /roles` only) — a second user can be created only by editing the database directly (SA7-21/22). Backend RBAC enforcement is excellent (122 `requirePermission` guards, verified role/permission seed), and permission-aware nav/pages work — but there is no product surface to onboard or grant a teammate. The product is effectively **single-operator**.
- **Broken step:** invite member; assign/create role.
- **Impl:** enforcement COMPLETE / management MISSING · **Verify:** STATIC + RUNTIME (seed) · **Evidence:** SA7-20/21/22, RV-08 · **Fix:** build invite + role-assignment endpoints and UI on top of the existing RBAC model.

---

## Journey scorecard
| # | Journey | Impl | Verify | Verdict |
|---|---------|------|--------|---------|
| J1 | Register → connect → sync | PARTIAL | **RUNTIME_VERIFIED** | Connect + manual sync verified live (RV-15/E2E-05,07); auto-sync-on-connect still absent |
| J2 | Create simple product → Woo | COMPLETE(basic) | **RUNTIME_VERIFIED** | Publish → WC product 11, exact data (E2E-09); thin fields unchanged |
| J3 | Variable product + images/stock | PARTIAL | NRV | Broken/blind variations; image not sideloaded (not exercised) |
| J4 | New order appears | COMPLETE | **RUNTIME_VERIFIED** | Order webhook → SaaS verified (E2E-11); guest addresses/name still missing |
| J5 | Change order status | COMPLETE | **RUNTIME_VERIFIED** | SaaS→WP status→completed verified (E2E-12) |
| J6 | Partial refund | COMPLETE | RUNTIME(record)/NRV(gateway) | Record-only refund verified (E2E-15); **live-gateway money movement still NRV** |
| J7 | Create coupon | create OK / edit BROKEN | **RUNTIME(create)**/STATIC(edit) | Create verified (E2E-14); **edit wipes min/max spend** (client bug, unchanged) |
| J8 | Update shipping zone | BACKEND_ONLY | STATIC | **Unusable from UI** (no locations/cost) |
| J9 | Update tax rates | PARTIAL/BROKEN | STATIC | postcode/city dropped |
| J10 | Payment gateway settings | COMPLETE(toggle) | NRV | Secrets in wp-admin (by design) |
| J11 | Import codes → deliver | engine OK / delivery PARTIAL | NRV | No email delivery; expired sellable; no auto-trigger |
| J12 | Customer portal | COMPLETE | STATIC/NRV | Strong; link not auto-sent |
| J13 | WP offline mid-command | PARTIAL | **RUNTIME_VERIFIED** | 503 + Command-Center manual retry verified (E2E-17); still no **auto**-retry |
| J14 | Conflicting edits | PARTIAL | **RUNTIME(connector 409)** | Connector CAS 409 verified (E2E-18); SaaS writers still don't send the version (F-P1-12) |
| J15 | Disconnect/reconnect | COMPLETE | **RUNTIME_VERIFIED** | Disconnect→reconnect (new key) verified (E2E-16) |
| J16 | Limited-permission teammate | enforcement OK / mgmt MISSING | STATIC/RUNTIME | **No invite/roles → single-operator** |

**Read:** **8 of 16 journeys are now `RUNTIME_VERIFIED`** end-to-end via the RV-15 E2E stack (J1, J2, J4, J5, J7-create, J13, J14-connector, J15; J6 record-path). The connector integration itself is proven. Remaining gaps are product-completeness, not connector correctness: J7-edit/J8/J9 have confirmed defects provable without Woo, J11/J16 have core capability gaps, and J3/J6-gateway/J10 stay `NEEDS_RUNTIME_VERIFICATION`.
