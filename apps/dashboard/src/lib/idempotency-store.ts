/**
 * Bounded, TTL'd sessionStorage store of client-generated idempotency keys
 * (F-P1-19). A key is scoped by the authenticated store + operation type + target
 * entity (or a persisted local draft id for a create-without-target), so a
 * re-submit after a transient failure, repeated clicks, a component remount, or a
 * full page reload reuses the SAME key — the server reuses the command row
 * instead of creating a duplicate WordPress action.
 *
 * It stores ONLY `{ key, createdAt }` — never request payloads, command payloads,
 * connector secrets, or authentication material. Entries carry a creation time
 * and are dropped past a TTL, and the total number of entries is bounded, so
 * stale keys can never accumulate indefinitely.
 */

const PREFIX = "wpm.idem.";
const DRAFT_PREFIX = "wpm.idem.draft.";
const TTL_MS = 24 * 60 * 60 * 1000; // 24h
const MAX_ENTRIES = 200;

interface KeyEntry {
  key: string;
  createdAt: number;
}

function store(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function uuid(): string {
  return globalThis.crypto.randomUUID();
}

function scopeName(storeId: string, operation: string, target: string): string {
  return `${PREFIX}${storeId}|${operation}|${target}`;
}

function draftName(storeId: string, operation: string): string {
  return `${DRAFT_PREFIX}${storeId}|${operation}`;
}

/** Reads a non-expired entry, removing it if malformed or past its TTL. */
function readValid(s: Storage, name: string): KeyEntry | null {
  try {
    const raw = s.getItem(name);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as KeyEntry;
    if (!parsed || typeof parsed.key !== "string" || typeof parsed.createdAt !== "number") {
      s.removeItem(name);
      return null;
    }
    if (Date.now() - parsed.createdAt > TTL_MS) {
      s.removeItem(name);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function persist(s: Storage, name: string, key: string): void {
  const entry: KeyEntry = { key, createdAt: Date.now() };
  try {
    s.setItem(name, JSON.stringify(entry));
  } catch {
    /* quota exceeded — the key is still returned for this submit */
  }
}

/**
 * Returns the existing (non-expired) idempotency key for this scope, or creates
 * and persists a fresh one. Reused across retries, repeated clicks, remounts, and
 * page reloads until it is cleared.
 */
export function getOrCreateIdempotencyKey(
  storeId: string,
  operation: string,
  target: string,
): string {
  const s = store();
  if (!s) return uuid();
  prune(s);
  const name = scopeName(storeId, operation, target);
  const existing = readValid(s, name);
  if (existing) return existing.key;
  const key = uuid();
  persist(s, name, key);
  return key;
}

/**
 * Clears the key at a terminal lifecycle point: terminal success, explicit
 * cancellation, acknowledged permanent failure, or an explicit "new action".
 */
export function clearIdempotencyKey(
  storeId: string,
  operation: string,
  target: string,
): void {
  const s = store();
  try {
    s?.removeItem(scopeName(storeId, operation, target));
  } catch {
    /* ignore */
  }
}

/**
 * A persisted local DRAFT identity for a create-without-a-server-target (coupon,
 * taxonomy term). It survives reload, so the create's idempotency key survives
 * reload too. Cleared alongside the key on success/cancel.
 */
export function getOrCreateDraftTarget(storeId: string, operation: string): string {
  const s = store();
  if (!s) return uuid();
  const name = draftName(storeId, operation);
  const existing = readValid(s, name);
  if (existing) return existing.key;
  const id = uuid();
  persist(s, name, id);
  return id;
}

/** Clears the persisted draft identity for a create-without-target. */
export function clearDraftTarget(storeId: string, operation: string): void {
  const s = store();
  try {
    s?.removeItem(draftName(storeId, operation));
  } catch {
    /* ignore */
  }
}

/** Drops expired entries; if still over MAX_ENTRIES, drops the oldest. */
function prune(s: Storage): void {
  try {
    const names: string[] = [];
    for (let i = 0; i < s.length; i += 1) {
      const n = s.key(i);
      if (n && n.startsWith(PREFIX)) names.push(n);
    }
    const live: Array<{ name: string; createdAt: number }> = [];
    for (const n of names) {
      const e = readValid(s, n); // also removes expired entries
      if (e) live.push({ name: n, createdAt: e.createdAt });
    }
    if (live.length <= MAX_ENTRIES) return;
    live.sort((a, b) => a.createdAt - b.createdAt);
    for (const e of live.slice(0, live.length - MAX_ENTRIES)) {
      s.removeItem(e.name);
    }
  } catch {
    /* ignore */
  }
}
