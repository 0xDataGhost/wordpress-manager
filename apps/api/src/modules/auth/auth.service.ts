import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { env } from "../../config/env";
import { db } from "../../db";
import { passwordResetTokens } from "../../db/schema/password-reset-tokens";
import { storeUsers } from "../../db/schema/store-users";
import { stores, type StoreRow } from "../../db/schema/stores";
import { users, type UserRow } from "../../db/schema/users";
import { sendPasswordResetEmail } from "../../lib/email";
import {
  ConflictError,
  PasswordResetEmailDisabledError,
  UnauthorizedError,
  ValidationError,
} from "../../lib/errors";
import { signAccessToken, verifyRefreshToken } from "../../lib/jwt";
import { logger } from "../../lib/logger";
import { hashPassword, verifyPassword } from "../../lib/password";
import {
  generateResetToken,
  hashResetToken,
  isPasswordResetConfigured,
} from "../../lib/password-reset-token";
import { loadPermissionKeys, loadRoleSlugs } from "../rbac/rbac.service";
import { createStoreWithOwner, getStoreById } from "../stores/stores.service";
import type { LoginInput, RegisterInput } from "./auth.schemas";
import {
  issueRefreshToken,
  revokeAllRefreshTokensForUser,
  revokeRefreshToken,
  rotateRefreshToken,
} from "./token.service";

/** Same message for every invalid/expired/used token — never reveals which. */
const INVALID_RESET_TOKEN = "Invalid or expired reset token";

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthResult {
  user: PublicUser;
  store: StoreRow;
  accessToken: string;
  refreshToken: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface MeResult {
  user: PublicUser;
  store: StoreRow | null;
  roles: string[];
  permissions: string[];
}

function toPublicUser(user: UserRow): PublicUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

/** Picks the active store a user's session should be scoped to. */
async function resolveCurrentStore(userId: string): Promise<StoreRow | null> {
  const [row] = await db
    .select({ store: stores })
    .from(storeUsers)
    .innerJoin(stores, eq(stores.id, storeUsers.storeId))
    .where(and(eq(storeUsers.userId, userId), eq(storeUsers.isActive, true)))
    .orderBy(storeUsers.createdAt)
    .limit(1);

  return row?.store ?? null;
}

/**
 * Registers a new owner account: creates the user and their first store
 * atomically, assigns the owner role, then issues a token pair.
 */
export async function register(input: RegisterInput): Promise<AuthResult> {
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (existing.length > 0) {
    throw new ConflictError("Email is already registered");
  }

  const passwordHash = await hashPassword(input.password);

  const { user, store } = await db.transaction(async (tx) => {
    const [createdUser] = await tx
      .insert(users)
      .values({
        email: input.email,
        passwordHash,
        fullName: input.fullName,
      })
      .returning();

    if (!createdUser) {
      throw new Error("Failed to create user");
    }

    const createdStore = await createStoreWithOwner(tx, {
      name: input.storeName,
      ownerUserId: createdUser.id,
    });

    return { user: createdUser, store: createdStore };
  });

  const accessToken = signAccessToken({ userId: user.id, storeId: store.id });
  const refreshToken = await issueRefreshToken(user.id, store.id);

  return { user: toPublicUser(user), store, accessToken, refreshToken };
}

export async function login(input: LoginInput): Promise<AuthResult> {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  // Same error whether the user is missing, disabled, or the password is wrong.
  if (!user || !user.isActive) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const passwordOk = await verifyPassword(input.password, user.passwordHash);
  if (!passwordOk) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const store = await resolveCurrentStore(user.id);
  if (!store) {
    throw new UnauthorizedError("No active store for this account");
  }

  const accessToken = signAccessToken({ userId: user.id, storeId: store.id });
  const refreshToken = await issueRefreshToken(user.id, store.id);

  return { user: toPublicUser(user), store, accessToken, refreshToken };
}

/** Rotates the refresh token and mints a fresh access token. */
export async function refresh(refreshToken: string): Promise<TokenPair> {
  const claims = verifyRefreshToken(refreshToken);
  const rotated = await rotateRefreshToken(claims);

  const [user] = await db
    .select({ isActive: users.isActive })
    .from(users)
    .where(eq(users.id, rotated.userId))
    .limit(1);

  if (!user || !user.isActive) {
    throw new UnauthorizedError("Account is no longer active");
  }

  const accessToken = signAccessToken({
    userId: rotated.userId,
    storeId: rotated.storeId,
  });

  return { accessToken, refreshToken: rotated.refreshToken };
}

/**
 * Best-effort logout: revokes the presented refresh token if it is valid.
 * Returns the resolved { userId, storeId } when a valid token was revoked (so
 * the caller can audit the logout), or null for an invalid/expired token.
 */
export async function logout(
  refreshToken: string,
): Promise<{ userId: string; storeId: string } | null> {
  try {
    const claims = verifyRefreshToken(refreshToken);
    await revokeRefreshToken(claims.jti);
    return { userId: claims.userId, storeId: claims.storeId };
  } catch {
    // An invalid/expired token has nothing to revoke; logout is idempotent.
    return null;
  }
}

export async function getMe(
  userId: string,
  storeId: string,
): Promise<MeResult> {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) {
    throw new UnauthorizedError();
  }

  const [store, roles, permissions] = await Promise.all([
    getStoreById(storeId),
    loadRoleSlugs(userId, storeId),
    loadPermissionKeys(userId, storeId),
  ]);

  return { user: toPublicUser(user), store, roles, permissions };
}

/** Composes the dashboard reset link the user opens from their email. */
function buildResetUrl(token: string): string {
  const base = env.PUBLIC_APP_URL ?? "http://localhost:5173";
  const url = new URL("/reset-password", base);
  url.searchParams.set("token", token);
  return url.toString();
}

/**
 * Starts a password reset for the given email. Disabled mode fails closed before
 * account lookup, token generation, persistence, or email dispatch, returning
 * one typed response for every address. Enabled mode remains enumeration-safe:
 * it always resolves the SAME way whether or not the account exists. Email is dispatched
 * fire-and-forget so its latency (and success/failure) never leaks existence or
 * affects response timing. A missing reset key or unknown/inactive account simply
 * yields no token and no mail — never an error to the client.
 */
export async function requestPasswordReset(
  email: string,
  requestId?: string,
  options: {
    sendEmail?: typeof sendPasswordResetEmail;
  } = {},
): Promise<void> {
  if (!env.PASSWORD_RESET_EMAIL_ENABLED) {
    throw new PasswordResetEmailDisabledError();
  }

  const correlationId = requestId ?? randomUUID();

  const [user] = await db
    .select({ id: users.id, email: users.email, isActive: users.isActive })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user || !user.isActive) {
    return;
  }

  if (!isPasswordResetConfigured()) {
    logger.error(
      { event: "password_reset_not_configured", requestId: correlationId },
      "PASSWORD_RESET_HASH_KEY not configured; cannot issue a reset token",
    );
    return;
  }

  const token = generateResetToken();
  const tokenHash = hashResetToken(token);
  const expiresAt = new Date(
    Date.now() + env.PASSWORD_RESET_TOKEN_TTL_MINUTES * 60_000,
  );

  await db.transaction(async (tx) => {
    // One live token per user: retire any still-unused ones before issuing.
    await tx
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(passwordResetTokens.userId, user.id),
          isNull(passwordResetTokens.usedAt),
        ),
      );

    await tx
      .insert(passwordResetTokens)
      .values({ userId: user.id, tokenHash, expiresAt });
  });

  // Fire-and-forget (best-effort delivery): decoupled so email latency/success
  // never affects response timing or reveals whether the account exists. The
  // rejection is ALWAYS handled here (it can never become an unhandled
  // rejection). The structured failure log carries a correlation id and the
  // transport error only — never the token, reset URL, token hash, the new
  // password, or SMTP credentials. Reliability limitation: there is no retry or
  // durable queue (that reduces to the missing worker, F-P1-16).
  const sendEmail = options.sendEmail ?? sendPasswordResetEmail;
  void sendEmail({
    to: user.email,
    resetUrl: buildResetUrl(token),
    ttlMinutes: env.PASSWORD_RESET_TOKEN_TTL_MINUTES,
  }).catch((err: unknown) =>
    logger.error(
      {
        err,
        event: "password_reset_email_delivery_failed",
        requestId: correlationId,
      },
      "Password-reset email delivery failed",
    ),
  );
}

export interface ResetPasswordResult {
  userId: string;
  storeId: string | null;
}

/**
 * Completes a password reset: verifies the token by its keyed fingerprint,
 * enforces expiry + single-use atomically, sets the new password, and revokes
 * every existing refresh session (so a leaked session — possibly the attacker's —
 * dies). Every failure mode returns the SAME generic ValidationError so nothing
 * is revealed about token/account state.
 */
export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<ResetPasswordResult> {
  if (!isPasswordResetConfigured()) {
    throw new ValidationError(INVALID_RESET_TOKEN);
  }

  const tokenHash = hashResetToken(token);

  const [row] = await db
    .select()
    .from(passwordResetTokens)
    .where(eq(passwordResetTokens.tokenHash, tokenHash))
    .limit(1);

  if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now()) {
    throw new ValidationError(INVALID_RESET_TOKEN);
  }

  const passwordHash = await hashPassword(newPassword);

  // ONE transaction — claim the token (single-use), change the password, and
  // revoke every refresh session either ALL commit or ALL roll back. There is
  // never a partial state: not "token consumed but password unchanged", not
  // "password changed but old sessions still valid", not "password changed but
  // token still reusable".
  await db.transaction(async (tx) => {
    // Atomic single-use claim: only the first reset flips used_at from NULL, so a
    // replay (or a concurrent second request) matches 0 rows and is rejected.
    const claimed = await tx
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(passwordResetTokens.id, row.id),
          isNull(passwordResetTokens.usedAt),
        ),
      )
      .returning({ id: passwordResetTokens.id });

    if (claimed.length === 0) {
      throw new ValidationError(INVALID_RESET_TOKEN);
    }

    await tx
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, row.userId));

    // Same transaction executor → atomic with the token claim + password change.
    await revokeAllRefreshTokensForUser(row.userId, tx);
  });

  const store = await resolveCurrentStore(row.userId);
  return { userId: row.userId, storeId: store?.id ?? null };
}
