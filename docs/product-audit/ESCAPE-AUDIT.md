# ESCAPE AUDIT

Every situation that forces the operator out of the SaaS dashboard and back into wp-admin, WooCommerce settings, the database, SSH/CLI, or an external tool. An "escape" is only counted against the wp-admin-replacement claim when the task is **in the product's promised scope** (WooCommerce operations + digital fulfillment) — pure WordPress-CMS tasks are out of scope by design.

## Headline
- **Total escapes identified:** 16
- **Critical-blocker escapes (in-scope, break a core daily workflow):** 5 — ESC-2, ESC-3, ESC-4, ESC-5, ESC-7
- **Frequent-workflow escapes (in-scope, hit repeatedly in daily use):** 5 — ESC-6, ESC-12, ESC-13, ESC-14, ESC-16
- **Occasional-admin escapes:** 4 — ESC-8, ESC-9, ESC-10, ESC-15
- **Acceptable-setup escapes:** 2 — ESC-1, ESC-11

**Is the escape rate compatible with the product promise?** **No.** The promise is "run the store day-to-day from the dashboard without returning to wp-admin." Five of the escapes are **critical blockers that require leaving the product (often to the database or a CLI, not even wp-admin)** for ordinary tasks — recover a password, add a teammate, run automations, manage a second store. Five more are frequent friction on core WooCommerce work (shipping setup, product fields, bulk ops). Only two escapes (initial connect, gateway credentials) are the kind of one-time setup escape a wp-admin replacement can legitimately keep. Until the critical blockers are closed, the dashboard is a **partial** replacement for a narrow, single-operator slice — not a full wp-admin substitute.

## Escapes by impact and frequency

| ID | Task | Target | Why the escape is needed | Frequency | Impact | Scope | Blocks claim? | Bucket | Evidence |
|----|------|--------|--------------------------|-----------|--------|-------|:--:|--------|----------|
| ESC-5 | Run / schedule automations (daily report, low-stock alerts, **auto-assign & auto-deliver digital codes on paid orders**) | CLI / cron | No worker or scheduler exists; the only trigger is a manual CLI (`tsx src/scripts/run-automation.ts`). The headline "auto-fulfillment" never fires on its own. | Continuous (should be automatic) | Critical | IN_SCOPE | **Yes** | Critical blocker | SA5-31, SA7-25/26/27 |
| ESC-2 | Recover a forgotten password | wp/db | Forgot/Reset pages are UI-only stubs; no backend endpoint. A locked-out user cannot self-recover. | Rare but total | Critical | IN_SCOPE | **Yes** | Critical blocker | SA1-06/07, SA7-38 |
| ESC-3 | Invite a colleague / add a team member | db | No invite endpoint or UI; a second user can only be inserted by editing the database. | Whenever the team grows | High | IN_SCOPE | **Yes** | Critical blocker | SA7-21 |
| ESC-4 | Assign or create a role | db | Roles are read-only (`GET /roles`); assignment/creation only via direct DB edit. | Occasional | High | IN_SCOPE | **Yes** | Critical blocker | SA7-22 |
| ESC-7 | Switch to / add a second store | (none) | JWT binds one store at login; no store switcher or create-store UI, despite the multi-tenant pitch. | Whenever managing >1 store | High | IN_SCOPE | **Yes** | Critical blocker | SA1-23, SA7-24 |
| ESC-13 | Set shipping-zone locations & method costs | wp-admin | Dashboard dialogs omit zone locations and method cost; the enable toggle is a no-op. A dashboard-made zone is unusable until finished in wp-admin. | Every shipping setup/change | High | IN_SCOPE | **Yes** | Frequent workflow | SA4-25/27/28 |
| ESC-14 | Set product SKU / sale price / tax / dimensions and assign categories | wp-admin | The product editor has 7 fields and cannot assign categories/tags to a product. | Per product | High | IN_SCOPE | **Yes** | Frequent workflow | SA2-10/12/16/17 |
| ESC-16 | Bulk-edit products / import-export catalog | wp-admin | Bulk update is API-only (no UI); no bulk delete; no import/export. | Catalog operations | Med–High | IN_SCOPE | Partial | Frequent workflow | SA2-31/32/35 |
| ESC-6 | Send WhatsApp order messages | external | Placeholder only; enqueues a no-op job and logs a notification claiming a message "would be sent." | Per order (if used) | High | IN_SCOPE | Partial | Frequent workflow | SA7-28 |
| ESC-12 | Notice & recover from a connector going offline | (none) | No `connector_offline` notification/alert; the operator finds out only when actions fail. | On outages | Med | IN_SCOPE | No | Frequent workflow | SA7-35, SA1-25 |
| ESC-11 | Configure payment-gateway credentials (API keys, test/live mode) | wp-admin | Secrets are intentionally never exposed to the SaaS; only enable/disable + title/description are editable. | Setup + occasional | Low–Med | IN_SCOPE (by design) | No | Acceptable setup | SA4-33/34 |
| ESC-1 | Connect the store (paste API URL + key in the plugin page) | wp-admin | The connect handshake is initiated from the wp-admin plugin settings. | Once per store | Low | Setup | No | Acceptable setup | SA1-16 |
| ESC-15 | Refund specific line items | wp-admin | Refunds are amount-only with whole-order restock; no per-line refund. | Per line-item refund | Med | IN_SCOPE | Partial | Occasional admin | SA3-23 |
| ESC-8 | Change WP core settings (site title, timezone, permalinks, language) | wp-admin | Not exposed (CMS scope). | Rare | Low–Med | OOS (CMS) | No | Occasional admin | SA7 WP-core inventory |
| ESC-9 | Manage plugins/themes/updates, site health, WP cron | wp-admin | Not exposed (admin scope). | Occasional | Med | OOS | No | Occasional admin | SA7 WP-core inventory |
| ESC-10 | Manage the general WP media library (non-product assets) | wp-admin | Only product-scoped media is handled. | Rare | Low | SCOPE_BOUNDARY | No | Occasional admin | SA7 WP-core inventory |

## Reading
- **The most damaging escapes are not to wp-admin — they are to the database and the CLI** (ESC-2/3/4/5). A "wp-admin replacement" that requires DB edits to add a user or a shell command to run its own automations is failing at a more basic level than WooCommerce coverage.
- **The in-scope WooCommerce escapes that matter for daily work** are shipping configuration (ESC-13), product fields/categorization (ESC-14), and bulk/import (ESC-16). These are the difference between "view/triage the store" (achievable) and "manage the catalog and fulfilment" (not yet).
- **Legitimately acceptable escapes** are only ESC-1 (one-time connect) and ESC-11 (gateway secrets by design). Everything else in the frequent/critical buckets is a gap to close, not a scope decision.
- **Net:** the current escape profile is consistent with an **alpha / narrow-pilot** tool, not with the stated promise of replacing wp-admin for daily operations.
