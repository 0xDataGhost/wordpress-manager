import { useCallback, useEffect, useState } from "react";
import { MessageSquare, Send } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { LoadingState } from "@/components/shared/LoadingState";
import { ErrorState } from "@/components/shared/ErrorState";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  clearIdempotencyKey,
  getOrCreateIdempotencyKey,
} from "@/lib/idempotency-store";
import { ApiError } from "@/lib/http";
import {
  addOrderWpNote,
  listOrderWpNotes,
  type OrderWpNoteDto,
} from "@/lib/orders-api";
import { formatDateTime } from "@/lib/utils";

type Banner = { tone: "success" | "error" | "warning"; message: string };

interface OrderWpNotesCardProps {
  orderId: string;
}

/**
 * WooCommerce order notes (Phase 27): a live timeline read from the store plus
 * an add-note form. Customer-facing notes may be emailed by WooCommerce, so the
 * form defaults to a private note. A disconnected store (503) renders a quiet
 * inline message instead of a page-level error.
 */
export function OrderWpNotesCard({ orderId }: OrderWpNotesCardProps) {
  const { hasPermission, store } = useAuth();
  const canAddNotes = hasPermission("orders.add_notes");

  const [notes, setNotes] = useState<OrderWpNoteDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [notConnected, setNotConnected] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);
  // Set when a submit fails transiently but the command is scheduled for
  // AUTOMATIC recovery (F-P1-19): rendered as a "retry scheduled" state, NOT a
  // permanent failure, and it blocks accidental resubmission.
  const [recovery, setRecovery] = useState<{
    nextAttemptAt: string | null;
  } | null>(null);

  const [noteText, setNoteText] = useState("");
  const [customerNote, setCustomerNote] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    setNotConnected(false);
    try {
      const result = await listOrderWpNotes(orderId);
      setNotes(result.items);
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setNotConnected(true);
      } else {
        setError(true);
      }
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  // F-P1-19: a reload/remount/retry-stable idempotency key for THIS note action,
  // kept in sessionStorage and cleared only on terminal success.
  const storeId = store?.id ?? "";
  const idemScope = { op: "order_note", target: orderId };

  /**
   * Explicit "new action": abandon the pending (auto-recovering) note, mint a
   * fresh key, and warn that the previous note may still complete.
   */
  function startNewNote() {
    clearIdempotencyKey(storeId, idemScope.op, idemScope.target);
    setRecovery(null);
    setBanner({
      tone: "warning",
      message:
        "قد تُضاف الملاحظة السابقة تلقائيًا عند عودة الاتصال. أي إرسال جديد سيُنشئ ملاحظة منفصلة.",
    });
  }

  async function handleSubmit() {
    const trimmed = noteText.trim();
    if (!trimmed) return;
    const idempotencyKey = getOrCreateIdempotencyKey(
      storeId,
      idemScope.op,
      idemScope.target,
    );
    setSubmitting(true);
    setBanner(null);
    try {
      await addOrderWpNote(orderId, { note: trimmed, customerNote, idempotencyKey });
      clearIdempotencyKey(storeId, idemScope.op, idemScope.target);
      setRecovery(null);
      setNoteText("");
      setCustomerNote(false);
      setBanner({
        tone: "success",
        message: customerNote
          ? "تمت إضافة الملاحظة وإرسالها للعميل."
          : "تمت إضافة الملاحظة الخاصة.",
      });
      await load();
    } catch (err) {
      const details =
        err instanceof ApiError
          ? (err.details as
              | { recoveryScheduled?: boolean; nextAttemptAt?: string | null }
              | undefined)
          : undefined;
      if (details?.recoveryScheduled) {
        // NOT a permanent failure — the note is scheduled for automatic retry.
        // Keep the key (the same note is recovering) and block resubmission.
        setRecovery({ nextAttemptAt: details.nextAttemptAt ?? null });
        setBanner(null);
      } else {
        setBanner({
          tone: "error",
          message: err instanceof Error ? err.message : "تعذّر إضافة الملاحظة.",
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-primary" />
          ملاحظات ووكومرس
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 pt-0">
        {banner ? (
          <div
            role="alert"
            className={
              banner.tone === "success"
                ? "rounded-md border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400"
                : banner.tone === "warning"
                  ? "rounded-md border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-700 dark:text-amber-400"
                  : "rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
            }
          >
            {banner.message}
          </div>
        ) : null}

        {recovery ? (
          <div
            role="status"
            aria-live="polite"
            className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-800 dark:text-amber-300"
          >
            <p className="font-medium">
              لم يتم توصيل الملاحظة الآن، لكنها مجدولة لإعادة المحاولة تلقائيًا
              {recovery.nextAttemptAt
                ? ` (المحاولة التالية ~${formatDateTime(recovery.nextAttemptAt)})`
                : ""}
              . لا حاجة لإعادة الإرسال — ستُضاف تلقائيًا عند عودة الاتصال.
            </p>
            <Button variant="outline" size="sm" onClick={startNewNote}>
              كتابة ملاحظة جديدة بدلاً من ذلك
            </Button>
          </div>
        ) : null}

        {loading ? (
          <LoadingState />
        ) : notConnected ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            المتجر غير متصل بووردبريس — لا يمكن عرض ملاحظات ووكومرس حالياً.
          </p>
        ) : error ? (
          <ErrorState
            description="تعذّر تحميل ملاحظات ووكومرس."
            onRetry={() => void load()}
          />
        ) : notes.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            لا توجد ملاحظات على هذا الطلب في ووكومرس بعد.
          </p>
        ) : (
          <ol className="space-y-3">
            {notes.map((note) => (
              <li
                key={note.noteId}
                className="rounded-md border border-border/60 bg-muted/20 px-4 py-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    label={
                      note.customerNote ? "ملاحظة للعميل" : "ملاحظة خاصة"
                    }
                    tone={note.customerNote ? "info" : "neutral"}
                  />
                  <span className="text-xs text-muted-foreground">
                    {note.addedBy || "—"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(note.dateCreated)}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm">{note.note}</p>
              </li>
            ))}
          </ol>
        )}

        {canAddNotes && !notConnected ? (
          <div className="space-y-3 border-t border-border/60 pt-4">
            <Textarea
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="اكتب ملاحظة تُضاف إلى الطلب في ووكومرس…"
              rows={3}
              maxLength={2000}
              disabled={submitting || !!recovery}
              aria-label="ملاحظة ووكومرس جديدة"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Switch
                  id="wp-note-customer"
                  checked={customerNote}
                  onCheckedChange={setCustomerNote}
                  disabled={submitting}
                />
                <Label htmlFor="wp-note-customer">إرسال للعميل</Label>
              </div>
              <Button
                onClick={() => void handleSubmit()}
                disabled={submitting || !!recovery || noteText.trim().length === 0}
              >
                <Send className="h-4 w-4" />
                {submitting ? "جارٍ الإضافة…" : "إضافة الملاحظة"}
              </Button>
            </div>
            {customerNote ? (
              <p className="text-xs text-muted-foreground">
                الملاحظات الموجهة للعميل قد يرسلها ووكومرس بالبريد الإلكتروني.
              </p>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
