/**
 * Money helpers that keep amounts as **exact decimal strings / integer cents** —
 * never JavaScript floating-point (F-P1-18). Cents are exact integers for every
 * supported amount (max 99,999,999.99 → 9,999,999,999 cents, well under
 * Number.MAX_SAFE_INTEGER = 9,007,199,254,740,991), so integer arithmetic on
 * them is lossless. We NEVER use `Number()`/`parseFloat`/`toFixed`/float math on
 * a money value: parsing is done on the digit substrings via `Number.parseInt`
 * (exact), and formatting is integer division/modulo.
 */

/** A non-negative decimal with up to 2 fractional digits, e.g. "0", "10", "19.9", "19.99". */
const MONEY_RE = /^\d{1,10}(?:\.\d{1,2})?$/;

/** True when `s` is a well-formed non-negative money string (≤ 2 decimal places). */
export function isMoneyString(s: string): boolean {
  return MONEY_RE.test(s);
}

/**
 * Parses an exact decimal money string to integer cents. Throws on malformed
 * input. No float: only integer parsing of the whole and fractional substrings.
 */
export function parseMoneyToCents(s: string): number {
  if (!MONEY_RE.test(s)) {
    throw new Error(`Invalid money string: ${JSON.stringify(s)}`);
  }
  const parts = s.split(".");
  const whole = parts[0] ?? "0";
  const cents = (parts[1] ?? "").padEnd(2, "0").slice(0, 2);
  // Exact integer arithmetic: whole ≤ 10 digits, so whole*100 stays well within
  // the safe-integer range; no floating-point is involved at any step.
  return Number.parseInt(whole, 10) * 100 + Number.parseInt(cents, 10);
}

/** Formats non-negative integer cents back to a canonical 2-dp decimal string. */
export function centsToMoneyString(cents: number): string {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new Error(`Invalid cents value: ${cents}`);
  }
  const whole = Math.trunc(cents / 100);
  const frac = cents % 100;
  return `${whole}.${String(frac).padStart(2, "0")}`;
}

/**
 * Normalizes any accepted money representation to a canonical 2-dp string, or
 * null when it is not a valid money value. Strings are handled float-free via
 * cents. A numeric input (only seen on inbound connector JSON, never on the
 * outbound money-movement amount) is canonicalized via its shortest round-trip
 * string; a value with more than 2 decimals is rejected (null) rather than
 * lossily rounded.
 */
export function normalizeMoney(value: string | number | undefined | null): string | null {
  if (value === undefined || value === null) return null;
  const s = typeof value === "string" ? value : String(value);
  return isMoneyString(s) ? centsToMoneyString(parseMoneyToCents(s)) : null;
}
