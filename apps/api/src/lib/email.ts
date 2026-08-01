import nodemailer, { type Transporter } from "nodemailer";
import { env, isEmailConfigured, isProduction } from "../config/env";

/**
 * Minimal transactional-email adapter (F-P0-01).
 *
 * Primary path: a real SMTP transport (nodemailer) when SMTP_* is configured.
 * It is mandatory whenever PASSWORD_RESET_EMAIL_ENABLED=true.
 * Fallback: nodemailer's built-in `jsonTransport` — a REAL nodemailer transport
 * that serialises the message instead of sending it — is allowed ONLY in
 * development/test so those flows work without an SMTP server. Production never
 * uses jsonTransport and never silently continues without a real transport.
 *
 * Credentials come only from the environment (validated at boot) — never
 * hardcoded. See config/env.ts for the SMTP_* variables and their guards.
 */

let transporter: Transporter | null = null;

function getTransport(): Transporter {
  if (transporter) return transporter;

  if (isEmailConfigured()) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth:
        env.SMTP_USER && env.SMTP_PASSWORD
          ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }
          : undefined,
    });
    return transporter;
  }

  // Not configured. In production enabled mode cannot reach this because the
  // boot guard requires SMTP_HOST + SMTP_FROM. Fail loudly rather than ever
  // using jsonTransport in production if another caller invokes the adapter.
  if (isProduction) {
    throw new Error(
      "SMTP is not configured in production; refusing the jsonTransport fallback.",
    );
  }

  // Dev/test only: a real nodemailer transport that returns the message as JSON
  // (no network), so the flow is inspectable without an SMTP server.
  transporter = nodemailer.createTransport({ jsonTransport: true });
  return transporter;
}

/** Resettable for tests that reconfigure SMTP env between cases. */
export function resetEmailTransportForTest(): void {
  transporter = null;
}

const FROM_FALLBACK = "WooManager <no-reply@localhost>";

export interface PasswordResetEmail {
  to: string;
  resetUrl: string;
  ttlMinutes: number;
}

/**
 * Sends the password-reset link. Resolves once handed to the transport (or
 * serialised by jsonTransport). Throws on a real transport error so the caller
 * can decide — the forgot-password flow deliberately swallows that so it never
 * reveals whether an address exists.
 */
export async function sendPasswordResetEmail(
  input: PasswordResetEmail,
): Promise<void> {
  const from = env.SMTP_FROM ?? FROM_FALLBACK;
  const subject = "إعادة تعيين كلمة المرور";
  const text = [
    "لقد طلبت إعادة تعيين كلمة المرور لحسابك.",
    "",
    `افتح الرابط التالي لتعيين كلمة مرور جديدة (صالح لمدة ${input.ttlMinutes} دقيقة، ولمرة واحدة):`,
    input.resetUrl,
    "",
    "إذا لم تطلب ذلك، تجاهل هذه الرسالة ولن يتغيّر شيء.",
  ].join("\n");
  const safeUrl = input.resetUrl.replace(/"/g, "&quot;");
  const html = [
    '<div dir="rtl" style="font-family:system-ui,Arial,sans-serif;line-height:1.7">',
    "<p>لقد طلبت إعادة تعيين كلمة المرور لحسابك.</p>",
    `<p>افتح الرابط التالي لتعيين كلمة مرور جديدة (صالح لمدة ${input.ttlMinutes} دقيقة، ولمرة واحدة):</p>`,
    `<p><a href="${safeUrl}">إعادة تعيين كلمة المرور</a></p>`,
    "<p>إذا لم تطلب ذلك، تجاهل هذه الرسالة ولن يتغيّر شيء.</p>",
    "</div>",
  ].join("");

  await getTransport().sendMail({ from, to: input.to, subject, text, html });
}
