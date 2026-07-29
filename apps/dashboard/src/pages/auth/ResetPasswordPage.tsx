import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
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
import { resetPassword } from "@/lib/auth-api";
import { ApiError } from "@/lib/http";

const schema = z
  .object({
    password: z.string().min(8, "كلمة المرور يجب ألا تقل عن 8 أحرف"),
    confirmPassword: z.string().min(1, "تأكيد كلمة المرور مطلوب"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "كلمتا المرور غير متطابقتين",
    path: ["confirmPassword"],
  });

type ResetForm = z.infer<typeof schema>;

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [done, setDone] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ResetForm>({
    resolver: zodResolver(schema),
    defaultValues: { password: "", confirmPassword: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await resetPassword(token, values.password);
      setDone(true);
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.message
          : "تعذّر إعادة تعيين كلمة المرور. حاول مرة أخرى.";
      setError("root", { message });
    }
  });

  // Guard: the page is only reachable with a token from the emailed link.
  if (!token) {
    return (
      <Card className="shadow-xl shadow-black/5">
        <CardHeader>
          <CardTitle>رابط غير صالح</CardTitle>
          <CardDescription>
            رابط إعادة التعيين غير مكتمل أو منتهي الصلاحية.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            to="/forgot-password"
            className="text-sm font-medium text-primary hover:underline"
          >
            اطلب رابطًا جديدًا
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (done) {
    return (
      <Card className="shadow-xl shadow-black/5">
        <CardHeader>
          <CardTitle>تم تحديث كلمة المرور</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col items-center gap-3 py-2 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-success/10 text-success">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <p className="text-sm text-muted-foreground">
              تم تعيين كلمة المرور الجديدة. يمكنك الآن تسجيل الدخول.
            </p>
          </div>
          <Button
            className="mt-4 w-full"
            onClick={() => navigate("/login", { replace: true })}
          >
            الذهاب لتسجيل الدخول
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="shadow-xl shadow-black/5">
      <CardHeader>
        <CardTitle>تعيين كلمة مرور جديدة</CardTitle>
        <CardDescription>اختر كلمة مرور قوية لحسابك</CardDescription>
      </CardHeader>
      <CardContent>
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
            <Label htmlFor="password">كلمة المرور الجديدة</Label>
            <Input
              id="password"
              type="password"
              dir="ltr"
              placeholder="••••••••"
              autoComplete="new-password"
              {...register("password")}
            />
            {errors.password ? (
              <p className="text-xs text-destructive">
                {errors.password.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword">تأكيد كلمة المرور</Label>
            <Input
              id="confirmPassword"
              type="password"
              dir="ltr"
              placeholder="••••••••"
              autoComplete="new-password"
              {...register("confirmPassword")}
            />
            {errors.confirmPassword ? (
              <p className="text-xs text-destructive">
                {errors.confirmPassword.message}
              </p>
            ) : null}
          </div>

          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? "جارٍ الحفظ…" : "حفظ كلمة المرور"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
