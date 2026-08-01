import { pino, type LoggerOptions } from "pino";
import { env, isProduction } from "../config/env";

// Shared pino options (redaction + transport). Every process builds its logger
// from this via createLogger(service) so connector key material, tokens, and
// hashed fingerprints are censored identically no matter where they are logged.
const baseOptions: LoggerOptions = {
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.password",
      "*.passwordHash",
      "*.token",
      "*.accessToken",
      "*.refreshToken",
      "*.apiKey",
      "*.secret",
      // Connector key material — last-line defense against accidental logging.
      "*.plaintext",
      "*.apiKeyHash",
      "*.apiKeyCipher",
      "*.apiKeyIv",
      "*.apiKeyTag",
      // Digital code and customer token HMAC fingerprints — defense-in-depth so
      // that accidentally logging a DB row never exposes these keyed hashes.
      "*.codeHash",
      "*.tokenHash",
      "*.code",
      // Request fingerprint (F-P1-19) — comparison-only; never logged.
      "*.requestFingerprint",
    ],
    censor: "[REDACTED]",
  },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "SYS:standard",
            ignore: "pid,hostname",
          },
        },
      }),
};

/** Builds a logger tagged with the process name, sharing the redaction policy. */
export function createLogger(service: string) {
  return pino({ ...baseOptions, base: { service } });
}

export const logger = createLogger("api");

export type Logger = typeof logger;
