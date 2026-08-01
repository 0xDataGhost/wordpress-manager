# CRUD MATRIX

Per-resource CRUD completeness. Legend: ✅ full · ◑ partial/limited · ❌ absent · ➖ n/a. **Sync**: `BI` both dirs · `S→W` · `W→S` · `Local` (Postgres-only) · `Read` (live-read only). **Verification**: `STATIC` traced · `NRV` needs live-Woo runtime · `RUNTIME` executed · `TEST` unit-test. **UI Complete** = the operation is fully doable from the dashboard by a non-developer. Counts generated at audit time (not assumed): 29 API modules, 26 migrations, 39 dashboard page files.

| Resource | Create | Read | Update | Delete | Search | Filter | Sort | Pagination | Bulk | Import | Export | Sync | Verification | UI Complete | Notes (evidence) |
|----------|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|------|
| Stores | ◑ | ✅ | ◑ | ✅(disconnect) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | Local | STATIC | ❌ | `POST /stores` exists but no create/switch UI; only "current" store (SA1-12/23) |
| Products | ✅ | ✅ | ✅ | ✅ | ✅ | ◑ | ❌ | ✅ | ◑API | ❌ | ❌ | S→W/BI | NRV | ◑ | Create=local mirror + manual publish; 7-field editor; no SKU/sale/tax/category-assign; bulk API-only (SA2-*) |
| Variations | ✅ | ❌ | ◑API | ✅ | ➖ | ➖ | ➖ | ❌ | ❌ | ❌ | ❌ | S→W | NRV | ❌ | No list/read endpoint; update never called by UI; parent-attr decl missing (SA2-28/29) |
| Attributes | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ◑ | ❌ | ❌ | ❌ | S→W | NRV | ✅ | Managed globally, not assignable per-product (SA2-27/17) |
| Categories | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ◑ | ❌ | ❌ | ❌ | S→W | NRV | ◑ | Terms CRUD works; cannot assign to a product (SA2-27/17) |
| Tags | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ◑ | ❌ | ❌ | ❌ | S→W | NRV | ◑ | Same as categories |
| Media | ✅ | ◑ | ❌ | ◑ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | S→W | NRV | ◑ | URL sideload only; requires published product; gallery write-only (SA2-19/20/30) |
| Orders | ❌ | ✅ | ◑ | ❌ | ✅ | ✅ | ◑ | ✅ | ❌ | ❌ | ❌ | BI | NRV | ◑ | No manual create; "update"=status+notes only; no line-item/address edit (SA3-*) |
| Refunds | ✅ | ✅ | ➖ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | S→W | NRV | ◑ | Amount-only (no line-item); money path guarded; needs live gateway (SA3-21/26/30) |
| Customers | ❌ | ✅ | ◑ | ❌ | ✅ | ◑ | ❌ | ✅ | ❌ | ❌ | ❌ | BI | NRV | ◑ | No create/delete/import; edit=address/name/phone only (SA3-40..51) |
| Coupons | ✅ | ✅ | ◑ | ✅ | ✅(code) | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | BI | NRV | ◑ | Edit BROKEN (wipes min/max spend); restrictions API-only (SA3-60/61/66) |
| Reviews | ➖ | ✅ | ◑ | ◑ | ❌ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ | BI | NRV | ✅ | Moderate+reply; no content edit, trash-only delete (SA3-80..89) |
| Settings (Woo groups) | ➖ | ✅ | ✅ | ➖ | ➖ | ➖ | ➖ | ➖ | ➖ | ❌ | ❌ | BI(read+write) | NRV | ◑ | general/products/tax groups; many fields missing (SA4-04..20) |
| Shipping zones | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | S→W/Read | NRV | ❌ | Cannot set zone **locations** from UI → zones match nothing (SA4-24/25) |
| Shipping methods | ✅ | ✅ | ◑ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | S→W | NRV | ❌ | Cannot set **cost**; enable toggle no-op (SA4-26/27/28) |
| Tax rates | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ◑ | ❌ | ❌ | ❌ | S→W/Read | NRV | ◑ | postcode/city silently dropped (SA4-21/22) |
| Payment gateways | ➖ | ✅ | ◑ | ➖ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | BI | NRV | ◑ | Enable/disable + title/desc only; secrets in wp-admin (SA4-31/32/33) |
| Digital inventory (codes) | ✅ | ✅ | ✅ | ◑ | ✅ | ✅ | ◑ | ✅ | ✅import | ✅ | ❌ | Local | STATIC | ✅ | Encrypted; strong dedupe; no export; auto-expiry missing (SA5-04/32) |
| Digital deliveries | ✅ | ✅ | ✅ | ➖ | ◑ | ✅ | ◑ | ✅ | ❌ | ➖ | ❌ | Local/W→S | NRV | ◑ | Auto-fulfill needs live webhook; email/whatsapp placeholder (SA5-10/15/17) |
| Customer access tokens | ✅ | ✅ | ◑(revoke) | ✅(revoke) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | Local | STATIC | ◑ | Staff-generated; not auto-sent to customer (SA5-18/19) |
| Suppliers | ✅ | ✅ | ✅ | ✅ | ✅ | ◑ | ◑ | ✅ | ❌ | ❌ | ❌ | Local | STATIC | ✅ | Full CRUD + metrics (SA5-28) |
| Users (team members) | ❌ | ◑ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | Local | STATIC | ❌ | Only self (register); no invite/list/edit (SA7-21) |
| Roles | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | Local | RUNTIME(seed) | ◑ | `GET /roles` only; seed-defined; read-only (SA7-22, RV-08) |
| Notifications | ◑(system) | ✅ | ✅(read) | ❌ | ❌ | ✅ | ❌ | ✅ | ✅(mark-all) | ➖ | ❌ | Local | STATIC | ◑ | In-app only; no email; some producers manual-only (SA7-33/34/36) |
| Automations | ➖(seeded) | ✅ | ✅(config/enable) | ➖ | ❌ | ❌ | ❌ | ◑ | ❌ | ❌ | ❌ | Local | STATIC | ◑ | Config UI real but engine is manual-CLI-only (SA7-25/29) |
| Audit logs | ➖(system) | ✅ | ➖ | ➖ | ◑ | ✅ | ❌ | ✅ | ➖ | ➖ | ❌ | Local | STATIC | ✅ | Read-only action log (SA7 / audit-logs module) |

### Summary reading
- **Resources with genuinely complete, dashboard-usable CRUD:** Attributes/Categories/Tags (minus product-assignment), Reviews (moderation), Suppliers, Digital inventory, Audit logs.
- **Read-mostly (view + narrow update):** Orders, Customers, Payment gateways, Notifications, Roles.
- **Create/Update present but defective or backend-only:** Products (thin editor), Coupons (edit bug), Shipping zones/methods (unusable from UI), Variations (write-blind).
- **No usable create/manage at all:** Stores (switch/add), Team users, manual Orders.
- **Cross-cutting gaps:** almost no **import/export**, almost no **bulk** UI, **sorting** absent everywhere, and every Woo-touching row is **NRV** (unverified against a live store).
