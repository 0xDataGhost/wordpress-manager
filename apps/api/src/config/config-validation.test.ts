import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { collectConfigErrors } from "./env";

// Cross-field boot-validation rules (the pure part of the boot guard). Importing
// ./env is safe here: its own boot check runs against the valid test env (dev/test),
// so it never exits; we then call the exported pure validator with synthetic input.

const base = {
  CORS_ORIGIN: "https://app.example.com" as const,
  PASSWORD_RESET_EMAIL_ENABLED: false,
};
const prodEnabled = {
  ...base,
  PASSWORD_RESET_EMAIL_ENABLED: true,
  PASSWORD_RESET_HASH_KEY: "k",
  SMTP_HOST: "smtp.example.com",
  SMTP_FROM: "no-reply@example.com",
};

test("production accepts disabled password-reset email without SMTP", () => {
  assert.deepEqual(
    collectConfigErrors({ ...base, PASSWORD_RESET_HASH_KEY: "k" }, true),
    [],
  );
});

test("a complete enabled production config passes", () => {
  assert.deepEqual(collectConfigErrors(prodEnabled, true), []);
});

test("enabled password-reset email REQUIRES SMTP_HOST + SMTP_FROM", () => {
  const errs = collectConfigErrors(
    {
      ...base,
      PASSWORD_RESET_EMAIL_ENABLED: true,
      PASSWORD_RESET_HASH_KEY: "k",
    },
    true,
  );
  assert.ok(
    errs.some((e) =>
      /SMTP_HOST and SMTP_FROM are required when PASSWORD_RESET_EMAIL_ENABLED=true/.test(
        e,
      ),
    ),
  );
});

test("production REQUIRES PASSWORD_RESET_HASH_KEY even when email is disabled", () => {
  const errs = collectConfigErrors(base, true);
  assert.ok(
    errs.some((e) =>
      /PASSWORD_RESET_HASH_KEY is required in production/.test(e),
    ),
  );
});

test("SMTP_USER and SMTP_PASSWORD must both be set or both be unset", () => {
  const onlyUser = collectConfigErrors(
    { ...base, SMTP_HOST: "s", SMTP_FROM: "f", SMTP_USER: "u" },
    false,
  );
  assert.ok(
    onlyUser.some((e) => /SMTP_USER and SMTP_PASSWORD must both/.test(e)),
  );
  const both = collectConfigErrors(
    {
      ...base,
      SMTP_HOST: "s",
      SMTP_FROM: "f",
      SMTP_USER: "u",
      SMTP_PASSWORD: "p",
    },
    false,
  );
  assert.deepEqual(both, []);
});

test("disabled mode does not require SMTP_HOST or SMTP_FROM", () => {
  assert.deepEqual(
    collectConfigErrors({ ...base, SMTP_HOST: "unused.example.com" }, false),
    [],
  );
});

test("development/test with password-reset email disabled needs no SMTP", () => {
  assert.deepEqual(collectConfigErrors(base, false), []);
});

test("digital-code keys must be paired", () => {
  assert.ok(
    collectConfigErrors(
      { ...base, DIGITAL_CODE_ENCRYPTION_KEY: "e" },
      false,
    ).some((e) =>
      /DIGITAL_CODE_ENCRYPTION_KEY and DIGITAL_CODE_HASH_KEY must both/.test(e),
    ),
  );
});

test("wildcard CORS is rejected only in production", () => {
  assert.deepEqual(
    collectConfigErrors(
      { CORS_ORIGIN: "*", PASSWORD_RESET_EMAIL_ENABLED: false },
      false,
    ),
    [],
  );
  assert.ok(
    collectConfigErrors({ ...prodEnabled, CORS_ORIGIN: "*" }, true).some((e) =>
      /CORS_ORIGIN must be an explicit/.test(e),
    ),
  );
});

const envModuleUrl = pathToFileURL(resolve("src/config/env.ts")).href;

function productionBoot(
  overrides: Record<string, string | undefined>,
): ReturnType<typeof spawnSync> {
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    DOTENV_CONFIG_PATH: "/dev/null",
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/test",
    REDIS_URL: "redis://127.0.0.1:6379",
    JWT_ACCESS_SECRET: "test-access-secret-at-least-thirty-two-characters",
    JWT_REFRESH_SECRET: "test-refresh-secret-at-least-thirty-two-characters",
    CORS_ORIGIN: "https://app.example.test",
    PASSWORD_RESET_HASH_KEY: "purpose-specific-test-key",
    ...overrides,
  };
  for (const name of ["SMTP_HOST", "SMTP_FROM", "SMTP_USER", "SMTP_PASSWORD"]) {
    if (!(name in overrides)) delete childEnv[name];
  }
  if (
    Object.prototype.hasOwnProperty.call(
      overrides,
      "PASSWORD_RESET_HASH_KEY",
    ) &&
    overrides.PASSWORD_RESET_HASH_KEY === undefined
  ) {
    delete childEnv.PASSWORD_RESET_HASH_KEY;
  }
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "--eval", `import(${JSON.stringify(envModuleUrl)})`],
    { cwd: process.cwd(), env: childEnv, encoding: "utf8" },
  );
}

test("production boot succeeds with password-reset email disabled and no SMTP", () => {
  const result = productionBoot({ PASSWORD_RESET_EMAIL_ENABLED: "false" });
  assert.equal(result.status, 0, result.stderr);
});

test("production boot fails when password-reset email is enabled without SMTP", () => {
  const result = productionBoot({ PASSWORD_RESET_EMAIL_ENABLED: "true" });
  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /SMTP_HOST and SMTP_FROM are required when PASSWORD_RESET_EMAIL_ENABLED=true/,
  );
});

test("production boot still fails without PASSWORD_RESET_HASH_KEY when email is disabled", () => {
  const result = productionBoot({
    PASSWORD_RESET_EMAIL_ENABLED: "false",
    PASSWORD_RESET_HASH_KEY: undefined,
  });
  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /PASSWORD_RESET_HASH_KEY is required in production/,
  );
});
