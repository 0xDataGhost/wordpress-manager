// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiError } from "@/lib/http";

// Minimal auth context: an authenticated store + all permissions.
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ store: { id: "store-1" }, hasPermission: () => true }),
}));

// Stub the order-notes API so we can drive the transient-recovery response.
const { addOrderWpNote, listOrderWpNotes } = vi.hoisted(() => ({
  addOrderWpNote: vi.fn(),
  listOrderWpNotes: vi.fn(async () => ({ items: [] })),
}));
vi.mock("@/lib/orders-api", () => ({ addOrderWpNote, listOrderWpNotes }));

import { OrderWpNotesCard } from "./OrderWpNotesCard";

// Radix UI components used inside the card expect these browser APIs.
afterEach(() => cleanup());

beforeEach(() => {
  sessionStorage.clear();
  addOrderWpNote.mockReset();
  listOrderWpNotes.mockClear();
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (!globalThis.matchMedia) {
    (globalThis as unknown as { matchMedia: unknown }).matchMedia = () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    });
  }
});

function typeNote(text: string): void {
  const textarea = screen.getByLabelText("ملاحظة ووكومرس جديدة");
  fireEvent.change(textarea, { target: { value: text } });
}

function submitButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: /إضافة الملاحظة/ }) as HTMLButtonElement;
}

const KEY_NAME = "wpm.idem.store-1|order_note|order-9";

describe("OrderWpNotesCard — recovery UX (F-P1-19 / part C)", () => {
  it("renders a 'scheduled for automatic retry' state (not a permanent error) and blocks resubmit", async () => {
    // The note submit fails transiently but is scheduled for automatic recovery.
    addOrderWpNote.mockRejectedValueOnce(
      new ApiError(503, "SERVICE_UNAVAILABLE", "delivery failed", {
        commandId: "cmd-1",
        recoveryScheduled: true,
        nextAttemptAt: "2026-07-29T10:05:00.000Z",
      }),
    );

    render(<OrderWpNotesCard orderId="order-9" />);
    await waitFor(() => expect(listOrderWpNotes).toHaveBeenCalled());

    typeNote("hello");
    fireEvent.click(submitButton());

    // A recovery notice appears (role=status) with the "retry scheduled" wording.
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("مجدولة لإعادة المحاولة");
    // It is NOT rendered as a permanent error alert.
    expect(screen.queryByRole("alert")).toBeNull();
    // Resubmission is disabled while recovery is pending.
    expect(submitButton().disabled).toBe(true);
    // The idempotency key is PRESERVED (the same note is auto-recovering).
    expect(sessionStorage.getItem(KEY_NAME)).not.toBeNull();
  });

  it("'new note' clears the key, warns the previous may still complete, and re-enables", async () => {
    addOrderWpNote.mockRejectedValueOnce(
      new ApiError(503, "SERVICE_UNAVAILABLE", "delivery failed", {
        commandId: "cmd-1",
        recoveryScheduled: true,
        nextAttemptAt: null,
      }),
    );
    render(<OrderWpNotesCard orderId="order-9" />);
    await waitFor(() => expect(listOrderWpNotes).toHaveBeenCalled());

    typeNote("hello");
    fireEvent.click(submitButton());
    await screen.findByRole("status");
    const keyBefore = sessionStorage.getItem(KEY_NAME);
    expect(keyBefore).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /كتابة ملاحظة جديدة/ }));

    // The persisted key is cleared → an explicit new action gets a fresh key.
    expect(sessionStorage.getItem(KEY_NAME)).toBeNull();
    // A warning explains the previous note may still complete.
    const warn = await screen.findByRole("alert");
    expect(warn.textContent).toContain("قد تُضاف الملاحظة السابقة");
    // The recovery notice is gone and the composer is usable again.
    expect(screen.queryByRole("status")).toBeNull();
  });
});
