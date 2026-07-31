import { beforeEach, describe, expect, it } from "vitest";
import {
  clearDraftTarget,
  clearIdempotencyKey,
  getOrCreateDraftTarget,
  getOrCreateIdempotencyKey,
} from "./idempotency-store";

/** In-memory Storage that persists across a simulated "reload" (same instance). */
class MockStorage implements Storage {
  private m = new Map<string, string>();
  get length(): number {
    return this.m.size;
  }
  clear(): void {
    this.m.clear();
  }
  getItem(k: string): string | null {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  key(i: number): string | null {
    return Array.from(this.m.keys())[i] ?? null;
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
  /** Test helper: raw value inspection. */
  raw(k: string): string | null {
    return this.getItem(k);
  }
}

let mock: MockStorage;

beforeEach(() => {
  mock = new MockStorage();
  (globalThis as unknown as { sessionStorage: Storage }).sessionStorage = mock;
});

const STORE = "store-1";
const OP = "order_note";

describe("idempotency-store", () => {
  it("reuses the same key across repeated calls (retries / repeated clicks)", () => {
    const a = getOrCreateIdempotencyKey(STORE, OP, "order-42");
    const b = getOrCreateIdempotencyKey(STORE, OP, "order-42");
    expect(b).toBe(a);
  });

  it("SURVIVES a page reload: sessionStorage persists → same key is reused", () => {
    const before = getOrCreateIdempotencyKey(STORE, OP, "order-42");
    // Simulate a reload: component state is gone, but sessionStorage persists.
    const afterReload = getOrCreateIdempotencyKey(STORE, OP, "order-42");
    expect(afterReload).toBe(before);
    // Persisted raw value contains ONLY the key + createdAt — no payload/secrets.
    const raw = JSON.parse(mock.raw("wpm.idem.store-1|order_note|order-42") as string);
    expect(Object.keys(raw).sort()).toEqual(["createdAt", "key"]);
  });

  it("scopes by store + operation + target (different scope → different key)", () => {
    const base = getOrCreateIdempotencyKey(STORE, OP, "order-42");
    expect(getOrCreateIdempotencyKey("store-2", OP, "order-42")).not.toBe(base);
    expect(getOrCreateIdempotencyKey(STORE, "coupon_create", "order-42")).not.toBe(base);
    expect(getOrCreateIdempotencyKey(STORE, OP, "order-99")).not.toBe(base);
  });

  it("EXPIRES a stale key past its TTL and issues a fresh one", () => {
    const name = "wpm.idem.store-1|order_note|order-42";
    // A very old entry (createdAt=0) is well past the TTL.
    mock.setItem(name, JSON.stringify({ key: "STALE", createdAt: 0 }));
    const fresh = getOrCreateIdempotencyKey(STORE, OP, "order-42");
    expect(fresh).not.toBe("STALE");
  });

  it("CLEARS the key at a terminal lifecycle point (success/cancel/new-action)", () => {
    const first = getOrCreateIdempotencyKey(STORE, OP, "order-42");
    clearIdempotencyKey(STORE, OP, "order-42");
    const second = getOrCreateIdempotencyKey(STORE, OP, "order-42");
    expect(second).not.toBe(first);
  });

  it("draft target (create-without-server-target) persists then clears", () => {
    const draft = getOrCreateDraftTarget(STORE, "coupon_create");
    expect(getOrCreateDraftTarget(STORE, "coupon_create")).toBe(draft); // reload-stable
    clearDraftTarget(STORE, "coupon_create");
    expect(getOrCreateDraftTarget(STORE, "coupon_create")).not.toBe(draft);
  });

  it("never persists a payload, secret, or auth material — only {key, createdAt}", () => {
    getOrCreateIdempotencyKey(STORE, OP, "order-42");
    const raw = mock.raw("wpm.idem.store-1|order_note|order-42") as string;
    const parsed = JSON.parse(raw);
    expect(Object.keys(parsed).sort()).toEqual(["createdAt", "key"]);
    expect(typeof parsed.key).toBe("string");
    expect(typeof parsed.createdAt).toBe("number");
  });
});
