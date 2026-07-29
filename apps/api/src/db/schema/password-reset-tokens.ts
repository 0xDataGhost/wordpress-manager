import {
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Password-reset tokens (F-P0-01). Account-level, NOT tenant-scoped: a reset
 * proves control of an email/account, not access to a store, so there is
 * deliberately no `store_id` here.
 *
 * SECURITY:
 *   - Only the keyed HMAC-SHA256 `token_hash` is stored (lib/password-reset-token,
 *     PASSWORD_RESET_HASH_KEY). The raw token exists only in the emailed link and
 *     is NEVER stored or logged.
 *   - `expires_at` bounds the lifetime; `used_at` makes the token single-use — the
 *     reset marks it used atomically (WHERE used_at IS NULL) so it cannot be
 *     replayed. Issuing a new token invalidates the user's prior unused tokens.
 */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // HMAC-SHA256(PASSWORD_RESET_HASH_KEY, rawToken) hex. Raw token NEVER stored.
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    // null = still usable; set atomically on first successful reset (single-use).
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    userIdx: index("password_reset_tokens_user_idx").on(table.userId),
    expiresIdx: index("password_reset_tokens_expires_idx").on(table.expiresAt),
  }),
);

export type PasswordResetTokenRow = typeof passwordResetTokens.$inferSelect;
export type NewPasswordResetTokenRow = typeof passwordResetTokens.$inferInsert;
