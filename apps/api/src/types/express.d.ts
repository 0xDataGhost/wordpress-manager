/**
 * Augments Express' Request with the authenticated tenant context attached by
 * the `authenticate` middleware. `permissionKeys` is memoised by `authorize`
 * so multiple permission checks in one request hit the database only once.
 */
declare global {
  namespace Express {
    interface Request {
      auth?: {
        userId: string;
        storeId: string;
        permissionKeys?: Set<string>;
      };
      // Tenant context resolved from a WordPress connector API key by the
      // `authenticateConnector` middleware (distinct from JWT-based `auth`).
      connector?: {
        storeId: string;
        connectionId: string;
        // Presented connector API key — REQUEST-SCOPED only, used solely by
        // `verifyConnectorSignature` as the HMAC secret. Never logged, never
        // returned to handlers (getConnector omits it) or in any response.
        key: string;
      };
      // Raw request body bytes captured by express.json's `verify` hook, so the
      // connector HMAC can be checked against the exact bytes the plugin signed
      // (not a re-serialization of the parsed body).
      rawBody?: Buffer;
    }
  }
}

export {};
