# WordPress Manager — Product Overview

> A multi-tenant SaaS dashboard that lets store operators run a WordPress /
> WooCommerce store — catalog, orders, refunds, coupons, customers, reviews, and
> settings — from one modern, Arabic-first control panel, without living inside
> wp-admin.

**Version:** 1.0.0 · **Status:** feature-complete, pilot-ready · **Repo:** `0xDataGhost/wordpress-manager`

---

## 1. The problem

Running a WooCommerce store day-to-day means living in **wp-admin** — a slow,
cluttered, desktop-oriented admin that mixes e-commerce work with WordPress
internals. For a growing store this creates real friction:

- **No separation of duties.** Everyone who touches orders effectively gets the
  keys to the whole site.
- **No safe delegation.** You can't give a support agent "refund + reply to
  reviews" without also exposing plugins, users, and settings.
- **No operational visibility.** No unified audit trail of who changed what, no
  clean view of fulfillment, no multi-store overview.
- **One store, one login.** Managing several stores means several wp-admin logins
  and no shared team model.

## 2. The solution

**WordPress Manager** is a dedicated operations dashboard that sits *beside*
WooCommerce and drives it through a secure connector. Operators get a fast,
purpose-built, Arabic-first (RTL) interface for exactly the e-commerce tasks they
do every day — with real roles, a full audit trail, and multi-store support —
while WordPress itself stays locked down.

It is **multi-tenant**: one deployment serves many independent stores, each with
its own team, permissions, data, and WooCommerce connection, fully isolated from
every other store.

---

## 3. Who it's for

| Persona | What they get |
|---|---|
| **Store owner** | Full control + team management, without handing out wp-admin. |
| **Manager** | Catalog, orders, coupons, reviews, shipping — the daily driver. |
| **Order employee** | Process orders and fulfillment; no settings or refunds-of-money. |
| **Customer support** | Edit customer details, moderate reviews, add order notes. |
| **Accountant / marketer** | Read-only financials / catalog + reports. |
| **Agencies** | Manage multiple client stores from one multi-tenant instance. |

Roles are **granular permissions**, not fixed tiers — every capability
(e.g. "refund money via gateway", "toggle payment gateways", "manage taxes") is a
separate permission you grant per team member.

---

## 4. What you can do from the dashboard

Everything below writes back to the live WooCommerce store through the secure
command pipeline (§6) — permission-gated, audit-logged, and safe against
double-applies and conflicts.

| Area | Capabilities |
|---|---|
| **Products** | Create, edit, publish, delete (trash/permanent), variations, bulk price/stock/status, image upload |
| **Catalog** | Categories, tags, attributes (full CRUD) |
| **Orders** | Change status, add private/customer notes, issue refunds — record-only **or real money back through the payment gateway** |
| **Coupons** | Full create/edit/delete (type, amount, expiry, usage limits, restrictions) |
| **Customers** | Edit name, phone, billing & shipping addresses |
| **Reviews** | Approve / hold / spam / trash, and reply as the store |
| **Store settings** | General/product/tax settings, shipping zones & methods, tax rates, enable/disable payment gateways |
| **Operations** | Command Center (every action + retry failures), live parity check vs. WordPress, notifications, full audit log |

### Stays in wp-admin by design (security boundary)

Installing plugins/themes, WP users & passwords, page/post content, **payment
gateway secret credentials**, and WooCommerce Subscriptions/Bookings. This is a
deliberate scope decision, not a gap — see [wp-admin-remainder.md](wp-admin-remainder.md).

---

## 5. Digital-fulfillment engine (built earlier, included)

Beyond storefront operations, the platform includes a complete **digital product
/ license-key fulfillment** system (relevant for code/key-delivery stores):
encrypted code inventory, automatic assignment & delivery on order events,
manual fulfillment, replacements, supplier & cost tracking, profit reports, and
customer self-service code access — all money-safe and audited.

---

## 6. How it works (architecture)

```
┌────────────────────┐        signed, idempotent         ┌───────────────────────┐
│  React Dashboard    │  ── commands (HMAC + keys) ─────▶ │  WordPress Connector   │
│  (Arabic RTL SPA)   │                                   │  (thin WP plugin)      │
│        │            │  ◀──── real-time webhooks ─────── │        │               │
└────────┼────────────┘                                   └────────┼──────────────┘
         │                                                         │
   ┌─────▼─────────────┐                                   ┌───────▼──────────────┐
   │  SaaS API (Node)   │  ── mirror + command outbox ──   │  WooCommerce store     │
   │  Postgres · Redis  │                                   │  (source of truth)     │
   └────────────────────┘                                   └───────────────────────┘
```

**The command outbox — the heart of the system.** Every change the dashboard makes
to WordPress flows through one safe pipeline:

- **Recorded before it's attempted** — nothing is lost if WordPress is briefly down;
  failures are retryable from the Command Center.
- **Idempotent** — a retry (even after a timeout) can never apply a change twice.
  This is what makes money refunds safe.
- **Echo-suppressed** — the webhook a change fires doesn't get re-processed as if it
  were an external edit (no loops, no double side-effects).
- **Compare-and-set** — if someone edited the same thing in wp-admin meanwhile, the
  dashboard gets a "refresh and retry" conflict instead of silently overwriting it.
- **Self-healing** — a scheduled/on-demand reconciliation compares the dashboard's
  mirror against WooCommerce and re-pulls anything a lost webhook missed.

**The connector plugin stays thin** — it only detects events, normalizes data, and
executes named commands. All business logic and decisions live in the SaaS, so the
store's WordPress install carries almost no custom code.

---

## 7. Security & trust

Security was audited adversarially before release; the design centers on it:

- **Tenant isolation** — every record is scoped to its store; audited clean. No
  store can ever see another store's data.
- **Payment secrets never leave WordPress** — the dashboard can enable/disable a
  gateway, but API keys/secrets are stripped at the connector and again at the SaaS.
- **Money-safe refunds** — a stable idempotency key end-to-end plus a database-level
  in-flight guard make double-refunds impossible, even under retries or concurrent
  clicks.
- **Signed transport** — every request between SaaS and WordPress is HMAC-signed
  with a replay window.
- **Full audit trail** — every sensitive action is logged with who/what/when
  (ids and counts only — never secrets or PII values).
- **Least privilege** — granular per-action permissions; money and config actions
  sit behind their own stricter permissions.

---

## 8. Technology

| Layer | Stack |
|---|---|
| Dashboard | React + Vite, TypeScript (strict), Arabic RTL, light/dark |
| API | Node.js + Express, TypeScript, Drizzle ORM, Zod validation |
| Data | PostgreSQL (mirror + tenant data), Redis (queues/jobs) |
| Workers | BullMQ background jobs |
| Connector | WordPress/WooCommerce plugin (PHP), HMAC-signed REST |
| Quality | 380 automated API tests, typecheck + lint gates, PHP lint |

---

## 9. Status & what's next

**Done (v1.0.0):** the full write-back platform is feature-complete and green —
multi-tenant core, all operational surfaces above, the security hardening, and the
digital-fulfillment engine. Architecturally it is a genuine multi-tenant SaaS.

**To make it a commercial, self-serve SaaS**, the remaining work is business/ops
layers rather than the product engine:

1. **Billing & plans** — subscriptions, plan tiers, quota enforcement.
2. **Self-serve onboarding** — signup → create store → connect WordPress → choose plan.
3. **Production hosting** — deploy (server, Postgres, Redis, domain, TLS) + monitoring.
4. **Email/notification infrastructure** — provider wiring for outbound messages.

Today it is **pilot-ready**: it can onboard one or a few real stores and run their
daily operations end-to-end.

---

## 10. Why it matters (the pitch)

> Give your team a fast, safe, purpose-built control panel for your store —
> delegate exactly the right access, see every change, and never expose WordPress
> internals or payment secrets. One dashboard, many stores, full audit trail.

- **Faster daily operations** than wp-admin, on a UI built for the job.
- **Safe delegation** — real roles, real permissions, real audit trail.
- **Money-safe by design** — refunds and stock changes can't double-apply.
- **Multi-store from day one** — agencies and multi-brand operators scale cleanly.
- **WordPress stays locked down** — the connector is thin; secrets stay in WP.
