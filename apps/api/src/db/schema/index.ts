/**
 * Drizzle schema barrel — the single source of truth for the database schema
 * and the input for drizzle-kit migration generation.
 *
 * Multi-tenant tables carry a `store_id` (tenant) column and every query must
 * scope by it. Keep all table definitions exported from this module.
 */

export * from "./users";
export * from "./stores";
export * from "./store-users";
export * from "./roles";
export * from "./permissions";
export * from "./role-permissions";
export * from "./user-roles";
export * from "./refresh-tokens";
export * from "./password-reset-tokens";
export * from "./store-connections";
export * from "./products";
export * from "./product-images";
export * from "./customers";
export * from "./orders";
export * from "./order-items";
export * from "./external-mappings";
export * from "./sync-jobs";
export * from "./webhook-events";
export * from "./notifications";
export * from "./automations";
export * from "./automation-logs";
export * from "./settings";
export * from "./audit-logs";
export * from "./digital-product-settings";
export * from "./suppliers";
export * from "./supplier-products";
export * from "./code-batches";
export * from "./digital-codes";
export * from "./code-assignments";
export * from "./digital-deliveries";
export * from "./delivery-attempts";
export * from "./customer-access-tokens";
export * from "./customer-code-views";
export * from "./wp-commands";
export * from "./order-refunds";
export * from "./product-taxonomies";
export * from "./coupons";
export * from "./product-reviews";
export * from "./store-config";
