import crypto from "node:crypto";
import type { TransactionContext } from "@/core/db";

const MAX_KEY_LENGTH = 128;
const VALID_KEY_PATTERN = /^[\x21-\x7E]{1,128}$/;

export class IdempotencyError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "IdempotencyError";
    this.status = status;
    this.code = code;
  }
}

export function mapIdempotencyError(
  err: unknown
): { status: number; body: { error: string; code: string } } | null {
  if (err instanceof IdempotencyError) {
    return {
      status: err.status,
      body: { error: err.message, code: err.code },
    };
  }
  return null;
}

/**
 * Extracts an idempotency key from standard HTTP headers (`Idempotency-Key`,
 * `X-Idempotency-Key`) or JSON body (`body.idempotencyKey`).
 *
 * Returns `undefined` when no key was supplied; throws `IdempotencyError` (400)
 * if a supplied key is malformed, non-string, whitespace-only, or > 128 chars.
 */
export function extractIdempotencyKey(
  request: Request,
  body?: Record<string, unknown> | null
): string | undefined {
  const headerRaw =
    request.headers.get("idempotency-key") ??
    request.headers.get("x-idempotency-key");

  // If the client explicitly sent an Idempotency-Key header, it must not be empty.
  if (headerRaw !== null) {
    const trimmed = headerRaw.trim();
    if (!trimmed || trimmed.length > MAX_KEY_LENGTH || !VALID_KEY_PATTERN.test(trimmed)) {
      throw new IdempotencyError(
        400,
        "INVALID_IDEMPOTENCY_KEY",
        "Idempotency key must be 1–128 printable ASCII characters with no spaces."
      );
    }
    return trimmed;
  }

  const raw = body?.idempotencyKey;
  if (raw === undefined || raw === null || raw === "") {
    return undefined;
  }
  if (typeof raw !== "string") {
    throw new IdempotencyError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "Idempotency key must be a non-empty string (1–128 printable ASCII characters)."
    );
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_KEY_LENGTH || !VALID_KEY_PATTERN.test(trimmed)) {
    throw new IdempotencyError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "Idempotency key must be 1–128 printable ASCII characters with no spaces."
    );
  }
  return trimmed;
}

function canonicalize(value: unknown, depth = 0): unknown {
  if (depth > 32 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => canonicalize(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const k of keys) {
      if (k === "idempotencyKey") continue; // Ignore key itself so header vs body retries match
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) {
        out[k] = canonicalize(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Deterministic SHA-256 fingerprint of a request payload (key-order independent),
 * used to detect accidental reuse of an Idempotency-Key with different parameters.
 */
export function computeRequestFingerprint(payload: unknown): string {
  const normalized = JSON.stringify(canonicalize(payload));
  return crypto.createHash("sha256").update(normalized || "null").digest("hex");
}

interface StoredIdempotencyEnvelope {
  __slIdemV: 2;
  requestHash?: string;
  body: unknown;
}

function isEnvelope(value: unknown): value is StoredIdempotencyEnvelope {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    (value as Record<string, unknown>).__slIdemV === 2 &&
    "body" in (value as Record<string, unknown>)
  );
}

/**
 * Idempotency guard for critical ERP mutations.
 * Records live in `stacklyra_idempotency` (kept 90 days) and are read/written inside
 * the tenant's advisory-locked Postgres transaction so concurrent retries resolve to one result.
 *
 * When `requestFingerprint` is provided and differs from the fingerprint originally stored
 * for `(scope, key)`, throws `IdempotencyError(409, "IDEMPOTENCY_KEY_REUSE_MISMATCH")`.
 */
export async function lookupIdempotencyRecord(
  ctx: TransactionContext,
  key: string | undefined,
  scope: string,
  requestFingerprint?: string
): Promise<{ responseStatus: number; responseBody: unknown } | null> {
  if (!key) return null;
  const record = await ctx.findIdempotency(scope, key);
  if (!record) return null;

  if (isEnvelope(record.responseBody)) {
    if (
      requestFingerprint &&
      record.responseBody.requestHash &&
      record.responseBody.requestHash !== requestFingerprint
    ) {
      throw new IdempotencyError(
        409,
        "IDEMPOTENCY_KEY_REUSE_MISMATCH",
        "This Idempotency-Key was already used with a different request payload. Generate a new key for a distinct operation."
      );
    }
    return {
      responseStatus: record.responseStatus,
      responseBody: record.responseBody.body,
    };
  }

  return record;
}

export async function storeIdempotencyRecord(
  ctx: TransactionContext,
  key: string | undefined,
  scope: string,
  responseStatus: number,
  responseBody: unknown,
  requestFingerprint?: string
): Promise<void> {
  if (!key) return;
  const wrapped: StoredIdempotencyEnvelope = {
    __slIdemV: 2,
    ...(requestFingerprint ? { requestHash: requestFingerprint } : {}),
    body: responseBody,
  };
  await ctx.storeIdempotency(scope, key, responseStatus, wrapped);
}

export function idempotencyResponseHeaders(replayed: boolean): Record<string, string> {
  return replayed ? { "X-Idempotent-Replayed": "true" } : {};
}
