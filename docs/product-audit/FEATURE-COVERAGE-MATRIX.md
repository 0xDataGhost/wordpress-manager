# FEATURE COVERAGE MATRIX

Legend — **Dashboard/API/Plugin/DB**: ✅ present & wired · ◑ partial/limited · ❌ absent · ➖ n/a. **Sync Direction**: `S→W` SaaS→WooCommerce · `W→S` WooCommerce→SaaS · `BI` both implemented · `Local` Postgres-only · `Read` live-read only · `—` no WP interaction. **Verification**: `RUNTIME` (executed) · `STATIC` (traced) · `TEST` (unit-test only) · `NRV` (needs live-Woo runtime verification). Every SaaS↔WP row is `NRV` — no live store was available. EV refs point to EVIDENCE-LEDGER.md.

## Onboarding & Connection
| Domain | Feature | Scope | Dash | API | Plugin | DB | Sync | Impl Status | Verification | Evidence | Escape | Priority |
|--------|---------|-------|:--:|:--:|:--:|:--:|:--:|-------------|:--:|----------|:--:|:--:|
| Auth | Register (+ store + owner) | PROMISED_CORE | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA1-01 | No | — |
| Auth | Login / logout / refresh | REQ_DAILY | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA1-02/03/04 | No | — |
| Auth | Forgot password | PROMISED_CORE | ◑ | ❌ | ➖ | ❌ | — | UI_ONLY | STATIC | SA1-06 | **wp/db** | P0 |
| Auth | Reset password | PROMISED_CORE | ◑ | ❌ | ➖ | ❌ | — | UI_ONLY | STATIC | SA1-07 | **wp/db** | P0 |
| Auth | Email verification | UNDEF | ❌ | ❌ | ➖ | ❌ | — | MISSING | STATIC | SA1-08 | n/a | P3 |
| Auth | Change password / profile | REQ_DAILY | ❌ | ❌ | ➖ | ❌ | — | MISSING | STATIC | SA7-39 | db | P2 |
| Store | Add / switch additional store | OPT | ❌ | ◑ | ➖ | ✅ | Local | BACKEND_ONLY | STATIC | SA1-12/23, SA7-24 | n/a | P1 |
| Connect | Generate / rotate connector key | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | Local | COMPLETE | STATIC | SA1-13/14 | No | — |
| Connect | Connect / verify / disconnect | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | BI | COMPLETE | **NRV** | SA1-16/17/15 | wp (once) | P2 |
| Connect | Connection status + health | REQ_DAILY | ✅ | ✅ | ✅ | ✅ | W→S | COMPLETE | **NRV** | SA1-18 | No | — |
| Connect | Auto initial sync on connect | UNDEF | ❌ | ❌ | ➖ | ➖ | — | MISSING | STATIC | SA1-21 | No | P2 |
| Connect | Manual sync trigger | REQ_DAILY | ✅ | ✅ | ✅ | ✅ | W→S | COMPLETE | **NRV** | SA1-22 | No | P1 |

## Products & Catalog
| Domain | Feature | Scope | Dash | API | Plugin | DB | Sync | Impl Status | Verification | Evidence | Escape | Priority |
|--------|---------|-------|:--:|:--:|:--:|:--:|:--:|-------------|:--:|----------|:--:|:--:|
| Products | Create (local) + publish to Woo | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA2-23/24 | No | P1 |
| Products | Edit / update | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA2-25 | No | — |
| Products | Delete / trash / archive | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA2-26 | No | — |
| Products | List / search / filter / paginate | PROMISED_CORE | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA2-34 | No | — |
| Products | SKU | REQ_DAILY | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA2-10 | **wp** | P1 |
| Products | Sale price + schedule | REQ_DAILY | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA2-12 | **wp** | P1 |
| Products | Tax status/class, weight, dimensions | REQ_DAILY | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA2-13/16 | **wp** | P2 |
| Products | Assign product → categories/tags | PROMISED_CORE | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA2-17 | **wp** | P1 |
| Products | Featured image on publish | PROMISED_CORE | ◑ | ◑ | ◑ | ✅ | S→W | PARTIAL | **NRV** | SA2-19 | wp | P2 |
| Products | Variations (create/delete) | PROMISED_CORE | ◑ | ✅ | ✅ | ◑ | S→W | PARTIAL | **NRV** | SA2-28 | wp | P1 |
| Products | Variation edit / list-read | REQ_DAILY | ❌ | ✅ | ✅ | ◑ | S→W | BACKEND_ONLY | STATIC | SA2-29 | wp | P2 |
| Products | Media / image sideload | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA2-30 | No | P2 |
| Catalog | Categories/tags/attributes CRUD | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA2-27 | No | — |
| Products | Bulk update | REQ_DAILY | ❌ | ✅ | ✅ | ➖ | S→W | BACKEND_ONLY | STATIC | SA2-31 | wp | P2 |
| Products | Bulk delete / duplicate / import-export | REQ_DAILY | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA2-32/33/35 | **wp** | P2 |
| Products | Variable/grouped/external/downloadable types | OPT | ❌ | ❌ | ◑ | ❌ | — | MISSING | STATIC | SA2-02/03/04/05 | wp | P2 |
| Products | Pull sync + webhook upsert | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | W→S | COMPLETE | **NRV** | SA2-36/37 | No | — |

## Orders & Refunds
| Domain | Feature | Scope | Dash | API | Plugin | DB | Sync | Impl Status | Verification | Evidence | Escape | Priority |
|--------|---------|-------|:--:|:--:|:--:|:--:|:--:|-------------|:--:|----------|:--:|:--:|
| Orders | List / detail / search / filter / paginate | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | W→S | COMPLETE | STATIC | SA3-01/02/03/04 | No | — |
| Orders | Status change | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA3-07 | No | — |
| Orders | WP notes (read/add) + internal notes | REQ_DAILY | ✅ | ✅ | ✅ | ✅ | BI | COMPLETE | **NRV** | SA3-16/17/18 | No | — |
| Orders | Bulk status update | REQ_DAILY | ❌ | ❌ | ❌ | ➖ | — | MISSING | STATIC | SA3-08 | wp | P2 |
| Orders | Billing/shipping address view+edit | REQ_DAILY | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA3-09 | **wp** | P1 |
| Orders | Line-item edit / manual order create | REQ_DAILY | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA3-11/20 | **wp** | P2 |
| Refunds | Full / partial (amount) refund | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA3-21/22 | No | P1 |
| Refunds | Gateway money movement | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA3-26 | No | P1 |
| Refunds | Double-refund guard + idempotency | PROMISED_CORE | ➖ | ✅ | ✅ | ✅ | S→W | COMPLETE/◑ | **NRV** | SA3-29/30/31, SA6-03 | No | P1 |
| Refunds | Line-item-specific refund | REQ_DAILY | ❌ | ❌ | ❌ | ➖ | — | MISSING | STATIC | SA3-23 | wp | P2 |
| Orders | Conflict from wp-admin edit | REQ_DAILY | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA3-32 | No | P2 |

## Customers · Coupons · Reviews
| Domain | Feature | Scope | Dash | API | Plugin | DB | Sync | Impl Status | Verification | Evidence | Escape | Priority |
|--------|---------|-------|:--:|:--:|:--:|:--:|:--:|-------------|:--:|----------|:--:|:--:|
| Customers | List / profile / metrics / addresses | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | W→S | COMPLETE | STATIC | SA3-40/41/42 | No | — |
| Customers | Edit address/name/phone → WP | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA3-43 | No | — |
| Customers | Create / delete / import-export | REQ_DAILY | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA3-45/46/50 | wp | P2 |
| Coupons | Create (full model) | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | S→W | COMPLETE | **NRV** | SA3-60 | No | — |
| Coupons | Edit (wipes min/max spend) | PROMISED_CORE | ◑ | ✅ | ✅ | ✅ | S→W | BROKEN | STATIC | SA3-61 | **wp** | P1 |
| Coupons | Delete + sync both directions | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | BI | COMPLETE | **NRV** | SA3-62/70 | No | — |
| Coupons | Product/category/email restrictions | REQ_DAILY | ❌ | ✅ | ✅ | ✅ | S→W | BACKEND_ONLY | STATIC | SA3-66 | wp | P2 |
| Reviews | List / filter / moderate / reply | PROMISED_CORE | ✅ | ✅ | ✅ | ✅ | BI | COMPLETE | **NRV** | SA3-80/82/83 | No | — |
| Reviews | Edit content / hard delete / verified-buyer | OPT | ❌ | ❌ | ◑ | ◑ | — | MISSING | STATIC | SA3-84/85/87 | wp | P3 |

## Store Configuration
| Domain | Feature | Scope | Dash | API | Plugin | DB | Sync | Impl Status | Verification | Evidence | Escape | Priority |
|--------|---------|-------|:--:|:--:|:--:|:--:|:--:|-------------|:--:|----------|:--:|:--:|
| General | Address / currency / number format | PROMISED_CORE | ✅ | ✅ | ✅ | ◑ | BI | COMPLETE | **NRV** | SA4-04/05 | No | — |
| General | Selling/shipping locations, enable-coupons | REQ_DAILY | ❌ | ❌ | ❌ | ➖ | — | MISSING | STATIC | SA4-06/07/09 | **wp** | P2 |
| Inventory | Manage-stock / low-stock / hide-OOS | PROMISED_CORE | ✅ | ✅ | ✅ | ◑ | BI | COMPLETE | **NRV** | SA4-10 | No | — |
| Inventory | Hold-stock / no-stock threshold / notif recipients | REQ_DAILY | ❌ | ❌ | ❌ | ➖ | — | MISSING | STATIC | SA4-11/12 | wp | P2 |
| Taxes | Tax settings + rate CRUD | PROMISED_CORE | ✅ | ✅ | ✅ | ◑ | BI | COMPLETE | **NRV** | SA4-18/21 | No | — |
| Taxes | Rate postcode/city | REQ_DAILY | ❌ | ◑ | ❌ | ➖ | S→W | BROKEN | STATIC | SA4-22 | **wp** | P2 |
| Shipping | Zone create/delete | PROMISED_CORE | ✅ | ✅ | ✅ | ◑ | S→W | COMPLETE | **NRV** | SA4-24/29 | No | — |
| Shipping | Zone locations (region scoping) | REQ_DAILY | ❌ | ✅ | ✅ | ➖ | S→W | BACKEND_ONLY | STATIC | SA4-25 | **wp** | P1 |
| Shipping | Method cost / formula | REQ_DAILY | ❌ | ✅ | ✅ | ➖ | S→W | BACKEND_ONLY | STATIC | SA4-27 | **wp** | P1 |
| Shipping | Method enable toggle | REQ_DAILY | ◑ | ◑ | ❌ | ➖ | — | UI_ONLY | STATIC | SA4-28 | **wp** | P1 |
| Payments | Gateway list + enable/disable + title/desc | PROMISED_CORE | ✅ | ✅ | ✅ | ◑ | BI | COMPLETE | **NRV** | SA4-31/32 | No | — |
| Payments | Gateway secrets / testmode / per-gateway config | OOS/REQ_DAILY | ❌ | ❌ | ❌ | ➖ | — | MISSING (by design) | TEST/STATIC | SA4-33/34 | **wp** | P2 |
| Emails | Any email settings | OPT | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA4-35 | wp | P3 |
| Accounts/Advanced | Guest checkout, HPOS, webhooks, pages | OOS | ❌ | ❌ | ❌ | ❌ | — | MISSING | STATIC | SA4-36/37 | wp | P3 |

## Digital Fulfillment & Customer Portal
| Domain | Feature | Scope | Dash | API | Plugin | DB | Sync | Impl Status | Verification | Evidence | Escape | Priority |
|--------|---------|-------|:--:|:--:|:--:|:--:|:--:|-------------|:--:|----------|:--:|:--:|
| Digital | Code import (bulk/manual) + dedupe + encryption | PROMISED_CORE | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC/TEST | SA5-02/04/05 | No | — |
| Digital | Assignment engine (no double-sell) | PROMISED_CORE | ➖ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA5-06/07 | No | — |
| Digital | Auto-assign on paid order | PROMISED_CORE | ➖ | ✅ | ➖ | ✅ | W→S | BACKEND_ONLY | **NRV** | SA5-10 | No | P1 |
| Digital | Auto-deliver on paid order | PROMISED_CORE | ◑ | ✅ | ➖ | ✅ | W→S | COMPLETE (dashboard only) | **NRV** | SA5-17 | No | P1 |
| Digital | Email / WhatsApp delivery | PROMISED_CORE | ◑ | ◑ | ➖ | ➖ | — | PLACEHOLDER | STATIC | SA5-15/16 | external | P1 |
| Digital | Refund/cancel → release/lock codes | PROMISED_CORE | ➖ | ✅ | ➖ | ✅ | W→S | COMPLETE | **NRV** | SA5-12/13 | No | P1 |
| Digital | Manual assign / replace / mark-invalid | PROMISED_CORE | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA5-25/26 | No | — |
| Digital | Auto-expiry (expired codes sellable) | REQ_DAILY | ❌ | ❌ | ➖ | ◑ | Local | MISSING | STATIC | SA5-32 | n/a | P1 |
| Digital | Depletion low-stock / periodic alerts | REQ_DAILY | ◑ | ◑ | ➖ | ✅ | Local | BACKEND_ONLY (manual CLI) | **NRV** | SA5-30/31 | script/cron | P1 |
| Digital | Order↔code reconciliation | REQ_DAILY | ❌ | ❌ | ➖ | ➖ | — | MISSING | STATIC | SA5-33 | n/a | P2 |
| Digital | Reports (profit/inventory/delivery) | REQ_DAILY | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA5-29 | No | — |
| Portal | Access token gen (staff) | PROMISED_CORE | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA5-18 | No | — |
| Portal | Auto-send link to customer | REQ_DAILY | ❌ | ❌ | ➖ | ➖ | — | MISSING | STATIC | SA5-19 | external | P1 |
| Portal | Lookup / reveal / copy / states (RTL) | PROMISED_CORE | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA5-20/22 | No | — |

## Sync · Team · Automations · AI · Notifications · UX
| Domain | Feature | Scope | Dash | API | Plugin | DB | Sync | Impl Status | Verification | Evidence | Escape | Priority |
|--------|---------|-------|:--:|:--:|:--:|:--:|:--:|-------------|:--:|----------|:--:|:--:|
| Sync | Command outbox (idempotent, echo-suppressed) | reliability | ➖ | ✅ | ✅ | ✅ | S→W | COMPLETE | STATIC | SA6-01/02/05 | No | — |
| Sync | Background workers (BullMQ) | reliability | ➖ | ❌ | ➖ | ➖ | — | PLACEHOLDER | STATIC | SA6-08 | script | P1 |
| Sync | Compare-and-set conflict (unused) | reliability | ◑ | ◑ | ✅ | ✅ | S→W | PARTIAL | **NRV** | SA6-04 | No | P2 |
| Sync | Incremental cursor / resume | scale | ❌ | ❌ | ➖ | ❌ | — | MISSING | STATIC | SA6-24 | No | P2 |
| Sync | Large-catalog (>10k) handling | scale | ➖ | ◑ | ✅ | ➖ | W→S | BROKEN (silent truncation) | STATIC | SA6-12 | No | P1 |
| Sync | Deletion propagation WP→SaaS | integrity | ➖ | ◑ | ◑ | ➖ | W→S | PARTIAL (coupons only) | STATIC | SA6-13 | No | P1 |
| Sync | Crash/restart recovery (sweeper) | reliability | ❌ | ❌ | ➖ | ➖ | — | MISSING | STATIC | SA6-10 | db | P1 |
| Sync | Reconciliation (count-only, buggy) | integrity | ◑ | ◑ | ✅ | ✅ | S→W | PARTIAL | STATIC | SA6-14/15 | No | P1 |
| Team | Invite member / create-edit roles | REQ_DAILY | ❌ | ❌ | ➖ | ✅ | Local | MISSING | STATIC | SA7-21/22 | **db** | P1 |
| Team | Backend RBAC enforcement (122 guards) | PROMISED_CORE | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC/RUNTIME | SA7-20, RV-08 | No | — |
| Automations | Rules config/enable/logs UI | REQ_DAILY | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA7-29 | No | — |
| Automations | Execution engine (triggers/schedule) | REQ_DAILY | ❌ | ◑ | ➖ | ✅ | Local | STUB/MANUAL | STATIC | SA7-25/26/27 | **script/cron** | P0 |
| Automations | WhatsApp send | OPT | ❌ | ◑ | ➖ | ➖ | — | PLACEHOLDER | STATIC | SA7-28 | external | P2 |
| AI | Suggestions (OpenAI + mock) | OPT | ✅ | ✅ | ➖ | ➖ | — | COMPLETE | STATIC | SA7-30/31 | No | — |
| AI | Usage limits / quota | REQ_DAILY | ❌ | ❌ | ➖ | ❌ | — | MISSING | STATIC | SA7-32 | n/a | P1 |
| Notif | In-app read/unread | REQ_DAILY | ✅ | ✅ | ➖ | ✅ | Local | COMPLETE | STATIC | SA7-33 | No | — |
| Notif | Email delivery / connector-offline / real-time order | REQ_DAILY | ❌ | ◑ | ➖ | ◑ | Local | PARTIAL/MISSING | STATIC | SA7-34/35/36 | n/a | P2 |
| UX | ErrorBoundary | IN_SCOPE | ❌ | ➖ | ➖ | ➖ | — | MISSING | STATIC | SA7-01 | n/a | P1 |
| UX | Loading/empty/error/confirm/pagination/debounce/RTL/theme | IN_SCOPE | ✅ | ➖ | ➖ | ➖ | — | COMPLETE | STATIC | SA7-02/03/06/07/12/13 | No | — |
| UX | Unsaved-changes guard / breadcrumbs / column sort | IN_SCOPE | ❌ | ➖ | ➖ | ➖ | — | MISSING | STATIC | SA7-16/15/09 | No | P3 |
