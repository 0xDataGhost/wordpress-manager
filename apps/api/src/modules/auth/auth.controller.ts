import type { Request, Response } from "express";
import { successResponse } from "../../lib/api-response";
import { getAuth } from "../../middleware/authenticate";
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from "../../db/schema/audit-logs";
import { recordAuditFromRequest } from "../audit-logs/audit-logs.recorder";
import { toStoreDto } from "../stores/stores.serializer";
import * as authService from "./auth.service";
import type {
  ForgotPasswordInput,
  LoginInput,
  LogoutInput,
  RefreshInput,
  RegisterInput,
  ResetPasswordInput,
} from "./auth.schemas";

function shapeAuth(result: authService.AuthResult) {
  return {
    user: result.user,
    store: toStoreDto(result.store),
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
  };
}

export async function register(req: Request, res: Response): Promise<void> {
  const result = await authService.register(req.body as RegisterInput);
  res
    .status(201)
    .json(successResponse(shapeAuth(result), "Registration successful"));
}

export async function login(req: Request, res: Response): Promise<void> {
  const result = await authService.login(req.body as LoginInput);
  // Login is not authenticated, so the store/user come from the result, not req.
  await recordAuditFromRequest(req, {
    action: AUDIT_ACTIONS.LOGIN,
    entityType: AUDIT_ENTITY_TYPES.USER,
    entityId: result.user.id,
    storeId: result.store.id,
    userId: result.user.id,
    message: "تسجيل دخول ناجح",
    metadata: { email: result.user.email },
  });
  res.status(200).json(successResponse(shapeAuth(result), "Login successful"));
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const { refreshToken } = req.body as RefreshInput;
  const tokens = await authService.refresh(refreshToken);
  res.status(200).json(successResponse(tokens, "Token refreshed"));
}

export async function logout(req: Request, res: Response): Promise<void> {
  const { refreshToken } = req.body as LogoutInput;
  const context = await authService.logout(refreshToken);
  // Only audit a real logout (a valid token was revoked); the endpoint is not
  // JWT-authenticated, so the tenant/user come from the resolved token context.
  if (context) {
    await recordAuditFromRequest(req, {
      action: AUDIT_ACTIONS.LOGOUT,
      entityType: AUDIT_ENTITY_TYPES.USER,
      entityId: context.userId,
      storeId: context.storeId,
      userId: context.userId,
      message: "تسجيل خروج",
    });
  }
  res.status(200).json(successResponse({ loggedOut: true }, "Logged out"));
}

const GENERIC_FORGOT_MESSAGE =
  "If an account exists for that email, a password reset link has been sent.";

export async function forgotPassword(
  req: Request,
  res: Response,
): Promise<void> {
  const { email } = req.body as ForgotPasswordInput;
  // Correlation id (pino-http sets req.id and echoes it as x-request-id) so an
  // email-delivery failure can be traced without logging any sensitive field.
  const rawId = (req as { id?: unknown }).id;
  const requestId = typeof rawId === "string" ? rawId : undefined;
  // When reset email is disabled the service throws one typed 503 before any
  // account lookup or side effect; the centralized handler serializes it.
  await authService.requestPasswordReset(email, requestId);
  // Identical response whether or not the account exists (no enumeration).
  res
    .status(200)
    .json(successResponse({ status: "ok" }, GENERIC_FORGOT_MESSAGE));
}

export async function resetPassword(
  req: Request,
  res: Response,
): Promise<void> {
  const { token, password } = req.body as ResetPasswordInput;
  const result = await authService.resetPassword(token, password);
  // Security-relevant event: audit against the user's resolved store (server-side;
  // never a client-supplied tenant). Best-effort — skips if no store resolves.
  await recordAuditFromRequest(req, {
    action: AUDIT_ACTIONS.PASSWORD_RESET_COMPLETED,
    entityType: AUDIT_ENTITY_TYPES.USER,
    entityId: result.userId,
    storeId: result.storeId ?? undefined,
    userId: result.userId,
    message: "إعادة تعيين كلمة المرور",
  });
  res
    .status(200)
    .json(
      successResponse(
        { status: "ok" },
        "Your password has been reset. You can now sign in with your new password.",
      ),
    );
}

export async function me(req: Request, res: Response): Promise<void> {
  const { userId, storeId } = getAuth(req);
  const result = await authService.getMe(userId, storeId);
  res.status(200).json(
    successResponse(
      {
        user: result.user,
        store: result.store ? toStoreDto(result.store) : null,
        roles: result.roles,
        permissions: result.permissions,
      },
      "",
    ),
  );
}
