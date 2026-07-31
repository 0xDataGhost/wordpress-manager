import assert from "node:assert/strict";
import { test } from "node:test";
import {
  centsToMoneyString,
  isMoneyString,
  normalizeMoney,
  parseMoneyToCents,
} from "./money";

test("isMoneyString accepts valid non-negative decimals with ≤2 dp", () => {
  for (const s of ["0", "10", "10.0", "10.00", "19.9", "19.99", "99999999.99"]) {
    assert.ok(isMoneyString(s), `${s} should be valid`);
  }
  for (const s of ["", "-5", "10.999", "1e2", "abc", "10,00", ".5", "10."]) {
    assert.ok(!isMoneyString(s), `${s} should be invalid`);
  }
});

test("parseMoneyToCents parses exactly, with no float error on trap values", () => {
  assert.equal(parseMoneyToCents("0"), 0);
  assert.equal(parseMoneyToCents("10"), 1000);
  assert.equal(parseMoneyToCents("10.0"), 1000);
  assert.equal(parseMoneyToCents("10.05"), 1005);
  assert.equal(parseMoneyToCents("19.99"), 1999);
  assert.equal(parseMoneyToCents("0.10"), 10);
  assert.equal(parseMoneyToCents("0.20"), 20);
  assert.equal(parseMoneyToCents("0.30"), 30);
  // The classic 0.1 + 0.2 float trap, done in exact integer cents:
  assert.equal(
    parseMoneyToCents("0.10") + parseMoneyToCents("0.20"),
    parseMoneyToCents("0.30"),
  );
  assert.equal(parseMoneyToCents("99999999.99"), 9_999_999_999);
});

test("parseMoneyToCents throws on malformed input (never silently coerces)", () => {
  for (const s of ["", "-1", "1.234", "abc", "NaN", "1e3"]) {
    assert.throws(() => parseMoneyToCents(s), /Invalid money string/);
  }
});

test("centsToMoneyString formats canonically (2 dp)", () => {
  assert.equal(centsToMoneyString(0), "0.00");
  assert.equal(centsToMoneyString(5), "0.05");
  assert.equal(centsToMoneyString(1000), "10.00");
  assert.equal(centsToMoneyString(1999), "19.99");
  assert.equal(centsToMoneyString(9_999_999_999), "99999999.99");
  assert.throws(() => centsToMoneyString(1.5), /Invalid cents/);
  assert.throws(() => centsToMoneyString(-1), /Invalid cents/);
});

test("round-trip string → cents → string is stable and canonical", () => {
  for (const [input, canonical] of [
    ["10", "10.00"],
    ["10.5", "10.50"],
    ["19.99", "19.99"],
    ["0", "0.00"],
  ] as const) {
    assert.equal(centsToMoneyString(parseMoneyToCents(input)), canonical);
  }
});

test("normalizeMoney canonicalizes strings float-free and rejects >2dp", () => {
  assert.equal(normalizeMoney("10"), "10.00");
  assert.equal(normalizeMoney("19.9"), "19.90");
  assert.equal(normalizeMoney(undefined), null);
  assert.equal(normalizeMoney(null), null);
  assert.equal(normalizeMoney("10.999"), null); // rejected, not lossily rounded
  // Numeric inbound edge (connector JSON): canonicalized via round-trip string.
  assert.equal(normalizeMoney(10), "10.00");
  assert.equal(normalizeMoney(19.99), "19.99");
});
