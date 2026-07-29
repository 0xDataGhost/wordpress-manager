import assert from "node:assert/strict";
import { test } from "node:test";
import { collectConfigErrors } from "./env";

// Cross-field boot-validation rules (the pure part of the boot guard). Importing
// ./env is safe here: its own boot check runs against the valid test env (dev/test),
// so it never exits; we then call the exported pure validator with synthetic input.

const base = { CORS_ORIGIN: "https://app.example.com" as const };
const prodOk = {
  ...base,
  PASSWORD_RESET_HASH_KEY: "k",
  SMTP_HOST: "smtp.example.com",
  SMTP_FROM: "no-reply@example.com",
};

test("a complete production config passes", () => {
  assert.deepEqual(collectConfigErrors(prodOk, true), []);
});

test("production REQUIRES SMTP_HOST + SMTP_FROM (no silent no-delivery fallback)", () => {
  const errs = collectConfigErrors(
    { ...base, PASSWORD_RESET_HASH_KEY: "k" },
    true,
  );
  assert.ok(
    errs.some((e) => /SMTP_HOST and SMTP_FROM are required in production/.test(e)),
  );
});

test("production REQUIRES PASSWORD_RESET_HASH_KEY", () => {
  const errs = collectConfigErrors(
    { ...base, SMTP_HOST: "s", SMTP_FROM: "f" },
    true,
  );
  assert.ok(errs.some((e) => /PASSWORD_RESET_HASH_KEY is required in production/.test(e)));
});

test("SMTP_USER and SMTP_PASSWORD must both be set or both be unset", () => {
  const onlyUser = collectConfigErrors(
    { ...base, SMTP_HOST: "s", SMTP_FROM: "f", SMTP_USER: "u" },
    false,
  );
  assert.ok(onlyUser.some((e) => /SMTP_USER and SMTP_PASSWORD must both/.test(e)));
  const both = collectConfigErrors(
    { ...base, SMTP_HOST: "s", SMTP_FROM: "f", SMTP_USER: "u", SMTP_PASSWORD: "p" },
    false,
  );
  assert.deepEqual(both, []);
});

test("SMTP_HOST without SMTP_FROM is rejected in every environment", () => {
  assert.ok(
    collectConfigErrors({ ...base, SMTP_HOST: "s" }, false).some((e) =>
      /SMTP_FROM is required when SMTP_HOST is set/.test(e),
    ),
  );
});

test("development/test without SMTP is allowed (jsonTransport path)", () => {
  assert.deepEqual(collectConfigErrors(base, false), []);
});

test("digital-code keys must be paired", () => {
  assert.ok(
    collectConfigErrors({ ...base, DIGITAL_CODE_ENCRYPTION_KEY: "e" }, false).some(
      (e) => /DIGITAL_CODE_ENCRYPTION_KEY and DIGITAL_CODE_HASH_KEY must both/.test(e),
    ),
  );
});

test("wildcard CORS is rejected only in production", () => {
  assert.deepEqual(collectConfigErrors({ CORS_ORIGIN: "*" }, false), []);
  assert.ok(
    collectConfigErrors({ ...prodOk, CORS_ORIGIN: "*" }, true).some((e) =>
      /CORS_ORIGIN must be an explicit/.test(e),
    ),
  );
});
