import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, mock, test, type TestContext } from "node:test";
import { eq, sql } from "drizzle-orm";

// The reset lib reads this key live from process.env, so setting it here (before
// any test body runs) is enough — no dependency on the boot-time env snapshot.
process.env.PASSWORD_RESET_HASH_KEY ??=
  "test-password-reset-hmac-key-deterministic-value";

import { db } from "../../db";
import { env } from "../../config/env";
import { passwordResetTokens } from "../../db/schema/password-reset-tokens";
import { refreshTokens } from "../../db/schema/refresh-tokens";
import { storeUsers } from "../../db/schema/store-users";
import { stores } from "../../db/schema/stores";
import { users } from "../../db/schema/users";
import {
  PasswordResetEmailDisabledError,
  UnauthorizedError,
  ValidationError,
} from "../../lib/errors";
import { hashPassword } from "../../lib/password";
import {
  generateResetToken,
  hashResetToken,
  resetTokenHashEquals,
  resetTokenRateKey,
} from "../../lib/password-reset-token";
import { forgotPasswordSchema, resetPasswordSchema } from "./auth.schemas";
import { login, requestPasswordReset, resetPassword } from "./auth.service";
import { issueRefreshToken } from "./token.service";

// ── Pure-unit tests (no database) ──────────────────────────────────────────

test("reset token is 256-bit, URL-safe, and unique per call", () => {
  const a = generateResetToken();
  const b = generateResetToken();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]+$/); // base64url, no padding
  assert.equal(Buffer.from(a, "base64url").length, 32);
});

test("hashResetToken is deterministic, irreversible, and not the raw token", () => {
  const token = generateResetToken();
  const h1 = hashResetToken(token);
  const h2 = hashResetToken(token);
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/); // hex SHA-256
  assert.notEqual(h1, token);
  assert.notEqual(hashResetToken(generateResetToken()), h1);
});

test("resetTokenHashEquals is a correct constant-time compare", () => {
  const h = hashResetToken(generateResetToken());
  assert.equal(resetTokenHashEquals(h, h), true);
  assert.equal(resetTokenHashEquals(h, hashResetToken("other")), false);
  assert.equal(resetTokenHashEquals(h, h.slice(0, 10)), false);
});

test("resetTokenRateKey is a non-secret fingerprint (not the token or auth hash)", () => {
  const token = generateResetToken();
  const key = resetTokenRateKey(token);
  assert.notEqual(key, token);
  assert.notEqual(key, hashResetToken(token));
  assert.ok(key.length <= 32);
});

test("password validation is enforced at the API boundary (Zod)", () => {
  assert.equal(
    forgotPasswordSchema.safeParse({ email: "nope" }).success,
    false,
  );
  assert.equal(
    forgotPasswordSchema.safeParse({ email: "USER@EXAMPLE.COM" }).success,
    true,
  );
  // Short password rejected; empty token rejected; valid pair accepted.
  assert.equal(
    resetPasswordSchema.safeParse({ token: "t", password: "short" }).success,
    false,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ token: "", password: "longenough1" })
      .success,
    false,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ token: "abc", password: "longenough1" })
      .success,
    true,
  );
});

// ── DB-integration tests (skip cleanly when no database is reachable) ───────
// The rest of the suite is pure-unit and needs no DB; these exercise the real
// flow when a migrated Postgres is available (e.g. the verification env).

let dbReady = false;

before(async () => {
  // Enabled behavior remains the default for this flow's existing integration
  // coverage; disabled behavior is isolated in explicit tests below.
  env.PASSWORD_RESET_EMAIL_ENABLED = true;
  try {
    await db.execute(sql`select 1`);
    dbReady = true;
  } catch {
    dbReady = false;
  }
});

test("forgot-password disabled: identical typed 503 before DB, token, or email work", async () => {
  const previous = env.PASSWORD_RESET_EMAIL_ENABLED;
  env.PASSWORD_RESET_EMAIL_ENABLED = false;
  const sendEmail = mock.fn(async () => {});
  const select = mock.method(db, "select", (() => {
    throw new Error(
      "database must not be queried while reset email is disabled",
    );
  }) as typeof db.select);

  const capture = async (email: string) => {
    try {
      await requestPasswordReset(email, undefined, { sendEmail });
      assert.fail("disabled password reset must reject");
    } catch (err) {
      assert.ok(err instanceof PasswordResetEmailDisabledError);
      return {
        statusCode: err.statusCode,
        code: err.code,
        message: err.message,
        details: err.details,
      };
    }
  };

  try {
    const existingShape = await capture("existing@example.test");
    const unknownShape = await capture("unknown@example.test");
    assert.deepEqual(existingShape, unknownShape);
    assert.deepEqual(existingShape, {
      statusCode: 503,
      code: "PASSWORD_RESET_EMAIL_DISABLED",
      message: "Password recovery is temporarily unavailable.",
      details: undefined,
    });
    assert.equal(
      select.mock.callCount(),
      0,
      "disabled mode must not query users",
    );
    assert.equal(
      sendEmail.mock.callCount(),
      0,
      "disabled mode must not send mail",
    );
  } finally {
    select.mock.restore();
    env.PASSWORD_RESET_EMAIL_ENABLED = previous;
  }
});

const PASSWORD_OLD = "OldPassw0rd!";
const PASSWORD_NEW = "NewPassw0rd!";

interface Fixture {
  userId: string;
  storeId: string;
  email: string;
}

/** Creates an active user + owned store + membership (login-ready), no seed needed. */
async function createUserWithStore(): Promise<Fixture> {
  const email = `reset_${randomUUID()}@example.test`;
  const passwordHash = await hashPassword(PASSWORD_OLD);
  const [user] = await db
    .insert(users)
    .values({ email, passwordHash, fullName: "Reset Test" })
    .returning();
  const [store] = await db
    .insert(stores)
    .values({
      name: "Reset Store",
      slug: `reset-${randomUUID()}`,
      ownerUserId: user!.id,
    })
    .returning();
  await db
    .insert(storeUsers)
    .values({ storeId: store!.id, userId: user!.id, isActive: true });
  return { userId: user!.id, storeId: store!.id, email };
}

/** Inserts a reset token and returns the RAW token (never persisted in real use). */
async function issueResetToken(
  userId: string,
  opts: { expired?: boolean } = {},
): Promise<string> {
  const token = generateResetToken();
  const expiresAt = new Date(
    Date.now() + (opts.expired ? -60_000 : 30 * 60_000),
  );
  await db
    .insert(passwordResetTokens)
    .values({ userId, tokenHash: hashResetToken(token), expiresAt });
  return token;
}

async function cleanup(fx: Fixture): Promise<void> {
  // ownerUserId is ON DELETE RESTRICT, so delete the store first (cascades
  // store_users + refresh_tokens), then the user (cascades reset + refresh rows).
  await db.delete(stores).where(eq(stores.ownerUserId, fx.userId));
  await db.delete(users).where(eq(users.id, fx.userId));
}

test("forgot-password: existing and unknown email both resolve the same (no enumeration)", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const fx = await createUserWithStore();
  const sendEmail = mock.fn(async () => {});
  try {
    // Existing account → a token row is created; unknown email → nothing, no throw.
    await assert.doesNotReject(
      requestPasswordReset(fx.email, undefined, { sendEmail }),
    );
    const rows = await db
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, fx.userId));
    assert.ok(rows.length >= 1, "existing account should get a reset token");
    assert.equal(
      sendEmail.mock.callCount(),
      1,
      "enabled mode attempts email once",
    );

    await assert.doesNotReject(
      requestPasswordReset(`missing_${randomUUID()}@example.test`, undefined, {
        sendEmail,
      }),
    );
    assert.equal(
      sendEmail.mock.callCount(),
      1,
      "unknown account sends no email",
    );
    // Both calls return undefined — the controller emits one constant message.
    const r = await requestPasswordReset(
      `missing_${randomUUID()}@example.test`,
      undefined,
      { sendEmail },
    );
    assert.equal(r, undefined);
  } finally {
    await cleanup(fx);
  }
});

test("forgot-password disabled: existing account persists no token and attempts no email", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const fx = await createUserWithStore();
  const previous = env.PASSWORD_RESET_EMAIL_ENABLED;
  env.PASSWORD_RESET_EMAIL_ENABLED = false;
  const sendEmail = mock.fn(async () => {});
  try {
    const beforeRows = await db
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, fx.userId));
    await assert.rejects(
      requestPasswordReset(fx.email, undefined, { sendEmail }),
      PasswordResetEmailDisabledError,
    );
    const afterRows = await db
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, fx.userId));
    assert.deepEqual(afterRows, beforeRows);
    assert.equal(sendEmail.mock.callCount(), 0);
  } finally {
    env.PASSWORD_RESET_EMAIL_ENABLED = previous;
    await cleanup(fx);
  }
});

test("reset-password: a valid token sets the new password and consumes the token", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const fx = await createUserWithStore();
  try {
    const token = await issueResetToken(fx.userId);
    const result = await resetPassword(token, PASSWORD_NEW);
    // Return shape leaks nothing (only ids).
    assert.deepEqual(Object.keys(result).sort(), ["storeId", "userId"]);
    assert.equal(result.userId, fx.userId);

    const [row] = await db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, fx.userId));
    assert.ok(row!.usedAt, "token must be marked used (single-use)");

    // New password logs in; old password no longer does.
    const session = await login({ email: fx.email, password: PASSWORD_NEW });
    assert.ok(session.accessToken);
    await assert.rejects(
      login({ email: fx.email, password: PASSWORD_OLD }),
      UnauthorizedError,
    );
  } finally {
    await cleanup(fx);
  }
});

test("reset-password: existing refresh sessions are revoked after a reset", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const fx = await createUserWithStore();
  try {
    await issueRefreshToken(fx.userId, fx.storeId);
    const token = await issueResetToken(fx.userId);
    await resetPassword(token, PASSWORD_NEW);

    const sessions = await db
      .select({ revokedAt: refreshTokens.revokedAt })
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, fx.userId));
    assert.ok(sessions.length >= 1);
    assert.ok(
      sessions.every((s) => s.revokedAt !== null),
      "every refresh session must be revoked after reset",
    );
  } finally {
    await cleanup(fx);
  }
});

test("reset-password: an invalid token is rejected with a generic error", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  await assert.rejects(
    resetPassword(generateResetToken(), PASSWORD_NEW),
    (err: unknown) =>
      err instanceof ValidationError &&
      err.message === "Invalid or expired reset token",
  );
});

test("reset-password: an expired token is rejected", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const fx = await createUserWithStore();
  try {
    const token = await issueResetToken(fx.userId, { expired: true });
    await assert.rejects(resetPassword(token, PASSWORD_NEW), ValidationError);
  } finally {
    await cleanup(fx);
  }
});

test("reset-password: a used token cannot be replayed", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const fx = await createUserWithStore();
  try {
    const token = await issueResetToken(fx.userId);
    await resetPassword(token, PASSWORD_NEW); // first use OK
    await assert.rejects(
      resetPassword(token, "AnotherPass9!"),
      ValidationError,
      "replay of a consumed token must fail",
    );
  } finally {
    await cleanup(fx);
  }
});

test("reset-password is atomic — an in-transaction failure rolls ALL steps back", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const fx = await createUserWithStore();
  // Wrap the REAL transaction so the whole body (token claim + password change +
  // session revoke) executes, then force a failure → Postgres rolls it all back.
  // Patches the shared `db` instance's method (a real object reference both the
  // test and auth.service hold), so it works regardless of module interop; no
  // production-only hooks.
  const realTransaction = db.transaction.bind(db);
  const patched = mock.method(db, "transaction", ((
    callback: (tx: never) => Promise<unknown>,
  ) =>
    realTransaction(async (tx) => {
      await callback(tx as never); // run claim + password update + revoke
      throw new Error("injected failure after token claim");
    })) as unknown as typeof db.transaction);
  try {
    await issueRefreshToken(fx.userId, fx.storeId);
    const token = await issueResetToken(fx.userId);
    await assert.rejects(
      resetPassword(token, PASSWORD_NEW),
      /injected failure after token claim/,
    );
    patched.mock.restore(); // restore before the verification queries below

    // Rollback proof — none of the three writes survived:
    const [tok] = await db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, fx.userId));
    assert.equal(tok!.usedAt, null, "token must remain UNUSED (not consumed)");

    // Password unchanged: the OLD password still logs in, the NEW one does not.
    const session = await login({ email: fx.email, password: PASSWORD_OLD });
    assert.ok(session.accessToken, "old password must still work");
    await assert.rejects(
      login({ email: fx.email, password: PASSWORD_NEW }),
      UnauthorizedError,
    );

    // The pre-existing refresh session was NOT revoked (revocation rolled back).
    const sessions = await db
      .select({ revokedAt: refreshTokens.revokedAt })
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, fx.userId));
    assert.ok(
      sessions.some((s) => s.revokedAt === null),
      "a pre-existing session must remain active after rollback",
    );
  } finally {
    patched.mock.restore();
    await cleanup(fx);
  }
});

test("reset-password: no token hash or password material is exposed by the flow", async (t: TestContext) => {
  if (!dbReady) return t.skip("database not reachable");
  const fx = await createUserWithStore();
  try {
    const token = await issueResetToken(fx.userId);
    const [stored] = await db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.userId, fx.userId));
    // The stored fingerprint is never the raw token.
    assert.notEqual(stored!.tokenHash, token);
    // The service return exposes only ids — no hash, no password fields.
    const result = await resetPassword(token, PASSWORD_NEW);
    const serialized = JSON.stringify(result);
    assert.ok(!serialized.includes(stored!.tokenHash));
    assert.ok(
      !/passwordHash|password_hash|tokenHash|token_hash/.test(serialized),
    );
  } finally {
    await cleanup(fx);
  }
});
