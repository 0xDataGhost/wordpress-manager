// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { CouponDto } from "@/lib/coupons-api";

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ store: { id: "store-1" } }),
}));

const { createCoupon, updateCoupon } = vi.hoisted(() => ({
  createCoupon: vi.fn(),
  updateCoupon: vi.fn(),
}));
vi.mock("@/lib/coupons-api", () => ({
  COUPON_DISCOUNT_TYPE_VALUES: ["percent", "fixed_cart", "fixed_product"],
  createCoupon,
  updateCoupon,
}));

import { CouponFormDialog } from "./CouponFormDialog";

afterEach(() => cleanup());

beforeEach(() => {
  sessionStorage.clear();
  createCoupon.mockReset();
  updateCoupon.mockReset();
  createCoupon.mockResolvedValue({});
  updateCoupon.mockResolvedValue({});
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
});

const BASE_COUPON: CouponDto = {
  id: "coupon-1",
  wpCouponId: 42,
  code: "SAVE10",
  discountType: "percent",
  amount: "10.00",
  description: null,
  freeShipping: false,
  usageCount: 0,
  usageLimit: null,
  usageLimitPerUser: null,
  dateExpires: null,
  restrictions: null,
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
};

const expectedEditPayload = (
  minimumAmount: number | null,
  maximumAmount: number | null,
) => ({
  code: "SAVE10",
  discountType: "percent" as const,
  amount: 10,
  description: null,
  freeShipping: false,
  usageLimit: null,
  usageLimitPerUser: null,
  dateExpires: null,
  minimumAmount,
  maximumAmount,
  individualUse: false,
  excludeSaleItems: false,
});

function couponWith(
  restrictions: Record<string, unknown> | null,
  overrides: Partial<CouponDto> = {},
): CouponDto {
  return { ...BASE_COUPON, restrictions, ...overrides };
}

function renderEdit(coupon: CouponDto = BASE_COUPON) {
  return render(
    <CouponFormDialog
      open
      coupon={coupon}
      onOpenChange={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
}

async function saveEdit(
  coupon: CouponDto,
  expectedPayload: ReturnType<typeof expectedEditPayload>,
): Promise<void> {
  renderEdit(coupon);
  fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
  await waitFor(() => expect(updateCoupon).toHaveBeenCalledOnce());
  expect(updateCoupon).toHaveBeenCalledWith(coupon.id, expectedPayload);
  expect(createCoupon).not.toHaveBeenCalled();
}

describe("CouponFormDialog — edit data integrity", () => {
  it("preserves both existing non-zero spend restrictions", async () => {
    await saveEdit(
      couponWith({ minimumAmount: "25.50", maximumAmount: "200.00" }),
      expectedEditPayload(25.5, 200),
    );
  });

  it("preserves a minimum-only restriction without inventing a maximum", async () => {
    await saveEdit(
      couponWith({ minimumAmount: "25.50" }),
      expectedEditPayload(25.5, null),
    );
  });

  it("preserves a maximum-only restriction without inventing a minimum", async () => {
    await saveEdit(
      couponWith({ maximumAmount: "200.00" }),
      expectedEditPayload(null, 200),
    );
  });

  it("preserves numeric zero without a truthy/falsy loss", async () => {
    await saveEdit(
      couponWith({ minimumAmount: 0 }),
      expectedEditPayload(0, null),
    );
  });

  it("preserves string zero without a truthy/falsy loss", async () => {
    await saveEdit(
      couponWith({ maximumAmount: "0.00" }),
      expectedEditPayload(null, 0),
    );
  });

  it("sends null when the minimum restriction is intentionally cleared", async () => {
    const coupon = couponWith({
      minimumAmount: "25.50",
      maximumAmount: "200.00",
    });
    renderEdit(coupon);
    fireEvent.change(screen.getByLabelText("الحد الأدنى للسلة"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));

    await waitFor(() => expect(updateCoupon).toHaveBeenCalledOnce());
    expect(updateCoupon).toHaveBeenCalledWith(
      coupon.id,
      expectedEditPayload(null, 200),
    );
  });

  it("sends null when the maximum restriction is intentionally cleared", async () => {
    const coupon = couponWith({
      minimumAmount: "25.50",
      maximumAmount: "200.00",
    });
    renderEdit(coupon);
    fireEvent.change(screen.getByLabelText("الحد الأقصى للسلة"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));

    await waitFor(() => expect(updateCoupon).toHaveBeenCalledOnce());
    expect(updateCoupon).toHaveBeenCalledWith(
      coupon.id,
      expectedEditPayload(25.5, null),
    );
  });

  it("keeps create-coupon payload behavior unchanged", async () => {
    render(
      <CouponFormDialog
        open
        coupon={null}
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("الكود"), {
      target: { value: "NEW10" },
    });
    fireEvent.change(screen.getByLabelText("القيمة"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "إنشاء" }));

    await waitFor(() => expect(createCoupon).toHaveBeenCalledOnce());
    expect(createCoupon).toHaveBeenCalledWith({
      code: "NEW10",
      discountType: "percent",
      amount: 10,
      description: null,
      freeShipping: false,
      usageLimit: null,
      usageLimitPerUser: null,
      dateExpires: null,
      minimumAmount: null,
      maximumAmount: null,
      individualUse: false,
      excludeSaleItems: false,
      idempotencyKey: expect.any(String),
    });
    expect(updateCoupon).not.toHaveBeenCalled();
  });

  it("resets form values when reopening and when switching coupons", async () => {
    const couponA = couponWith(
      { minimumAmount: "25.50", maximumAmount: "200.00" },
      { id: "coupon-a" },
    );
    const couponB = couponWith(
      { minimumAmount: "5.00" },
      { id: "coupon-b", code: "SAVE5", amount: "5.00" },
    );
    const props = {
      onOpenChange: vi.fn(),
      onSaved: vi.fn(),
    };
    const view = render(<CouponFormDialog open coupon={couponA} {...props} />);

    fireEvent.change(screen.getByLabelText("الحد الأدنى للسلة"), {
      target: { value: "999" },
    });
    view.rerender(
      <CouponFormDialog open={false} coupon={couponA} {...props} />,
    );
    view.rerender(<CouponFormDialog open coupon={couponA} {...props} />);
    expect(
      (screen.getByLabelText("الحد الأدنى للسلة") as HTMLInputElement).value,
    ).toBe("25.50");
    expect(
      (screen.getByLabelText("الحد الأقصى للسلة") as HTMLInputElement).value,
    ).toBe("200.00");

    view.rerender(<CouponFormDialog open coupon={couponB} {...props} />);
    expect(
      (screen.getByLabelText("الحد الأدنى للسلة") as HTMLInputElement).value,
    ).toBe("5.00");
    expect(
      (screen.getByLabelText("الحد الأقصى للسلة") as HTMLInputElement).value,
    ).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    await waitFor(() => expect(updateCoupon).toHaveBeenCalledOnce());
    expect(updateCoupon).toHaveBeenCalledWith(couponB.id, {
      ...expectedEditPayload(5, null),
      code: "SAVE5",
      amount: 5,
    });
  });
});
