import { useCallback, useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { LoadingState } from "@/components/shared/LoadingState";
import { ErrorState } from "@/components/shared/ErrorState";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  clearIdempotencyKey,
  getOrCreateIdempotencyKey,
} from "@/lib/idempotency-store";
import {
  createOrderRefund,
  listOrderRefunds,
  type OrderDto,
  type OrderRefundDto,
} from "@/lib/orders-api";
import { formatDateTime, formatMoney } from "@/lib/utils";

interface OrderRefundsCardProps {
  orderId: string;
  /** Decimal strings from the order mirror (exact money). */
  orderTotal: string;
  totalRefunded: string;
  currency: string;
  /** Called with the fresh order after a refund (status/totalRefunded change). */
  onOrderUpdated: (order: OrderDto) => void;
}

/** Parses a decimal money string to EXACT integer cents (no JS float). */
function moneyToCents(s: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return 0;
  const [whole, frac = ""] = s.split(".");
  return parseInt(whole, 10) * 100 + parseInt(`${frac}00`.slice(0, 2), 10);
}

/** Remaining refundable amount in exact integer cents, floored at zero. */
function remainingRefundableCents(total: string, refunded: string): number {
  return Math.max(0, moneyToCents(total) - moneyToCents(refunded));
}

/**
 * WooCommerce refunds (Phase 27): the mirror list plus a money-sensitive
 * create-refund dialog. The gateway toggle (real money movement) only renders
 * for holders of orders.refund_payment; everyone else creates record-only
 * refunds. 409/400 messages from the backend surface inside the dialog.
 */
export function OrderRefundsCard({
  orderId,
  orderTotal,
  totalRefunded,
  currency,
  onOrderUpdated,
}: OrderRefundsCardProps) {
  const { hasPermission, store } = useAuth();
  const canRefund = hasPermission("orders.refund");
  const canRefundPayment = hasPermission("orders.refund_payment");

  const [refunds, setRefunds] = useState<OrderRefundDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [restockItems, setRestockItems] = useState(false);
  const [refundPayment, setRefundPayment] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // Stable per-attempt idempotency key: generated once when the dialog opens so
  // a retry of the SAME refund (e.g. after a timeout) reuses it and the backend
  // never moves money twice (Phase 32 money-safety).

  const remainingCents = remainingRefundableCents(orderTotal, totalRefunded);
  const remaining = remainingCents / 100; // display value only; the guard uses cents

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const result = await listOrderRefunds(orderId);
      setRefunds(result.items);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  function openDialog() {
    setAmount("");
    setReason("");
    setRestockItems(false);
    setRefundPayment(false);
    setDialogError(null);
    setSubmitting(false);
    setDialogOpen(true);
  }

  async function handleSubmit() {
    // Money-safety (F-P1-18): the amount is sent as an EXACT decimal STRING; it
    // never passes through a JS float here. Validation is by shape + integer
    // cents; the server re-validates authoritatively in cents.
    const trimmed = amount.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed) || !/[1-9]/.test(trimmed)) {
      setDialogError("أدخل مبلغاً صحيحاً أكبر من صفر.");
      return;
    }
    const [whole, frac = ""] = trimmed.split(".");
    const amountCents =
      parseInt(whole, 10) * 100 + parseInt(`${frac}00`.slice(0, 2), 10);
    if (amountCents > remainingCents) {
      setDialogError(
        `المبلغ يتجاوز المتاح للاسترداد (${formatMoney(remaining, currency)}).`,
      );
      return;
    }
    setSubmitting(true);
    setDialogError(null);
    // F-P1-19: reload/retry-stable refund key scoped by the order; cleared on
    // terminal success so a genuinely new refund gets a fresh key.
    const storeId = store?.id ?? "";
    const idempotencyKey = getOrCreateIdempotencyKey(
      storeId,
      "order_refund",
      orderId,
    );
    try {
      const trimmedReason = reason.trim();
      const result = await createOrderRefund(orderId, {
        amount: trimmed,
        reason: trimmedReason === "" ? undefined : trimmedReason,
        refundPayment: canRefundPayment ? refundPayment : false,
        restockItems,
        idempotencyKey,
      });
      clearIdempotencyKey(storeId, "order_refund", orderId);
      setDialogOpen(false);
      onOrderUpdated(result.order);
      await load();
    } catch (err) {
      setDialogError(
        err instanceof Error ? err.message : "تعذّر إنشاء الاسترداد.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const columns: Column<OrderRefundDto>[] = [
    {
      key: "amount",
      header: "المبلغ",
      cell: (row) => (
        <span dir="ltr" className="font-medium">
          {formatMoney(row.amount, row.currency)}
        </span>
      ),
    },
    {
      key: "reason",
      header: "السبب",
      cell: (row) => (
        <span className="text-sm text-muted-foreground">
          {row.reason || "—"}
        </span>
      ),
    },
    {
      key: "refundedPayment",
      header: "نوع الاسترداد",
      cell: (row) => (
        <StatusBadge
          label={
            row.refundedPayment ? "أُعيد المبلغ عبر البوابة" : "استرداد سجلّي"
          }
          tone={row.refundedPayment ? "warning" : "neutral"}
        />
      ),
    },
    {
      key: "initiatedBy",
      header: "المصدر",
      cell: (row) => (
        <StatusBadge
          label={row.initiatedBy === "saas" ? "من اللوحة" : "من ووردبريس"}
          tone={row.initiatedBy === "saas" ? "info" : "neutral"}
        />
      ),
    },
    {
      key: "date",
      header: "التاريخ",
      cell: (row) => (
        <span className="text-sm">
          {formatDateTime(row.wpDateCreated ?? row.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="flex items-center gap-2">
          <RotateCcw className="h-5 w-5 text-primary" />
          الاستردادات
        </CardTitle>
        {canRefund ? (
          <Button
            variant="outline"
            onClick={openDialog}
            disabled={remaining <= 0}
          >
            <RotateCcw className="h-4 w-4" />
            إنشاء استرداد
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4 pt-0">
        {loading ? (
          <LoadingState />
        ) : error ? (
          <ErrorState
            description="تعذّر تحميل استردادات الطلب."
            onRetry={() => void load()}
          />
        ) : (
          <DataTable
            columns={columns}
            data={refunds}
            rowKey={(row) => row.id}
            emptyTitle="لا توجد استردادات"
            emptyDescription="لم يُسجَّل أي استرداد لهذا الطلب بعد."
          />
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>إنشاء استرداد</DialogTitle>
            <DialogDescription>
              يُنشأ الاسترداد في ووكومرس ويُخصم من إجمالي الطلب.
            </DialogDescription>
          </DialogHeader>

          {dialogError ? (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
            >
              {dialogError}
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="refund-amount">المبلغ</Label>
            <Input
              id="refund-amount"
              dir="ltr"
              type="number"
              inputMode="decimal"
              min={0}
              max={remaining}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={submitting}
            />
            <p className="text-xs text-muted-foreground">
              المتاح للاسترداد:{" "}
              <span dir="ltr">{formatMoney(remaining, currency)}</span>
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="refund-reason">السبب (اختياري)</Label>
            <Textarea
              id="refund-reason"
              rows={3}
              maxLength={500}
              placeholder="مثال: إلغاء بطلب من العميل"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div className="flex items-center gap-2">
            <Switch
              id="refund-restock"
              checked={restockItems}
              onCheckedChange={setRestockItems}
              disabled={submitting}
            />
            <Label htmlFor="refund-restock">إرجاع للمخزون</Label>
          </div>

          {canRefundPayment ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Switch
                  id="refund-payment"
                  checked={refundPayment}
                  onCheckedChange={setRefundPayment}
                  disabled={submitting}
                />
                <Label htmlFor="refund-payment">
                  إعادة المبلغ عبر بوابة الدفع
                </Label>
              </div>
              {refundPayment ? (
                <p className="text-xs font-medium text-destructive">
                  سيتم تحويل مبلغ حقيقي عبر بوابة الدفع.
                </p>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant={refundPayment ? "destructive" : "default"}
              onClick={() => void handleSubmit()}
              disabled={submitting || !amount}
            >
              {submitting ? "جارٍ الإنشاء…" : "إنشاء الاسترداد"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogOpen(false)}
              disabled={submitting}
            >
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
