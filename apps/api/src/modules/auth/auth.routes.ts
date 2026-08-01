import { Router } from "express";
import { env } from "../../config/env";
import { asyncHandler } from "../../lib/async-handler";
import { authenticate } from "../../middleware/authenticate";
import { rateLimit } from "../../middleware/rate-limit";
import { validate } from "../../middleware/validate";
import {
  forgotPassword,
  login,
  logout,
  me,
  refresh,
  register,
  resetPassword,
} from "./auth.controller";
import {
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
} from "./auth.schemas";

const router = Router();

router.post(
  "/register",
  rateLimit({ name: "auth:register" }),
  validate({ body: registerSchema }),
  asyncHandler(register),
);
router.post(
  "/login",
  rateLimit({ name: "auth:login" }),
  validate({ body: loginSchema }),
  asyncHandler(login),
);
router.post(
  "/refresh",
  rateLimit({ name: "auth:refresh" }),
  validate({ body: refreshSchema }),
  asyncHandler(refresh),
);
router.post(
  "/forgot-password",
  rateLimit({
    name: "auth:forgot-password",
    max: env.PASSWORD_RESET_RATE_LIMIT_MAX,
  }),
  validate({ body: forgotPasswordSchema }),
  asyncHandler(forgotPassword),
);
router.post(
  "/reset-password",
  rateLimit({
    name: "auth:reset-password",
    max: env.PASSWORD_RESET_RATE_LIMIT_MAX,
  }),
  validate({ body: resetPasswordSchema }),
  asyncHandler(resetPassword),
);
router.post("/logout", validate({ body: logoutSchema }), asyncHandler(logout));
router.get("/me", authenticate, asyncHandler(me));

export default router;
