// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ApiError } from "@/lib/http";

const { forgotPassword } = vi.hoisted(() => ({ forgotPassword: vi.fn() }));
vi.mock("@/lib/auth-api", () => ({ forgotPassword }));

import { ForgotPasswordPage } from "./ForgotPasswordPage";

afterEach(() => cleanup());

beforeEach(() => {
  forgotPassword.mockReset();
});

function renderPage(): void {
  render(
    <MemoryRouter>
      <ForgotPasswordPage />
    </MemoryRouter>,
  );
}

function submit(email = "owner@example.test"): void {
  fireEvent.change(screen.getByLabelText("البريد الإلكتروني"), {
    target: { value: email },
  });
  fireEvent.click(screen.getByRole("button", { name: "إرسال رابط الاستعادة" }));
}

describe("ForgotPasswordPage", () => {
  it("shows temporary unavailability and never shows email-sent success for the disabled code", async () => {
    forgotPassword.mockRejectedValueOnce(
      new ApiError(
        503,
        "PASSWORD_RESET_EMAIL_DISABLED",
        "Password recovery is temporarily unavailable.",
      ),
    );
    renderPage();
    submit();

    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("غير متاحة مؤقتًا");
    expect(status.textContent).not.toContain("فستصلك رسالة");
    expect(forgotPassword).toHaveBeenCalledWith("owner@example.test");
  });

  it("keeps the generic email-sent confirmation for enabled behavior", async () => {
    forgotPassword.mockResolvedValueOnce({ status: "ok" });
    renderPage();
    submit("unknown@example.test");

    expect(await screen.findByText(/إذا كان البريد مسجلاً لدينا/)).toBeTruthy();
    expect(screen.queryByText(/غير متاحة مؤقتًا/)).toBeNull();
  });
});
