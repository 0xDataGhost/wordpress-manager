import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link } from "react-router-dom";
import { ArrowRight, CircleAlert, MailCheck } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { forgotPassword } from "@/lib/auth-api";
import { ApiError } from "@/lib/http";

const schema = z.object({
  email: z
    .string()
    .min(1, "البريد الإلكتروني مطلوب")
    .email("صيغة البريد الإلكتروني غير صحيحة"),
});

type ForgotForm = z.infer<typeof schema>;

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ForgotForm>({
    resolver: zodResolver(schema),
    defaultValues: { email: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      // The response is intentionally generic (no account enumeration): show the
      // same confirmation regardless of whether the email is registered.
      await forgotPassword(values.email);
      setSent(true);
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === "PASSWORD_RESET_EMAIL_DISABLED"
      ) {
        setUnavailable(true);
        return;
      }
      const message =
        error instanceof ApiError
          ? error.message
          : "تعذّر إرسال الطلب. تحقق من اتصالك وحاول مرة أخرى.";
      setError("root", { message });
    }
  });

  return (
    <Card className="shadow-xl shadow-black/5">
      <CardHeader>
        <CardTitle>استعادة كلمة المرور</CardTitle>
        <CardDescription>
          أدخل بريدك الإلكتروني وسنرسل لك رابط إعادة التعيين
        </CardDescription>
      </CardHeader>
      <CardContent>
        {unavailable ? (
          <div
            role="status"
            className="flex flex-col items-center gap-3 py-4 text-center"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-warning/10 text-warning">
              <CircleAlert className="h-6 w-6" />
            </div>
            <p className="text-sm text-muted-foreground">
              استعادة كلمة المرور غير متاحة مؤقتًا. يمكنك العودة لتسجيل الدخول
              والمحاولة لاحقًا.
            </p>
          </div>
        ) : sent ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-success/10 text-success">
              <MailCheck className="h-6 w-6" />
            </div>
            <p className="text-sm text-muted-foreground">
              إذا كان البريد مسجلاً لدينا، فستصلك رسالة بها رابط إعادة التعيين.
            </p>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            {errors.root ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {errors.root.message}
              </div>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="email">البريد الإلكتروني</Label>
              <Input
                id="email"
                type="email"
                dir="ltr"
                placeholder="store@example.com"
                autoComplete="email"
                {...register("email")}
              />
              {errors.email ? (
                <p className="text-xs text-destructive">
                  {errors.email.message}
                </p>
              ) : null}
            </div>
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? "جارٍ الإرسال…" : "إرسال رابط الاستعادة"}
            </Button>
          </form>
        )}

        <Link
          to="/login"
          className="mt-6 flex items-center justify-center gap-1 text-sm text-primary hover:underline"
        >
          <ArrowRight className="h-4 w-4" />
          العودة لتسجيل الدخول
        </Link>
      </CardContent>
    </Card>
  );
}
