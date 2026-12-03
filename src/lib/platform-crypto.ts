import crypto from "crypto";
import { KNOWN_PUBLIC_SECRETS } from "./auth-jwt";

/**
 * Key material for the platform-admin area, kept separate from tenant sessions.
 *
 * PLATFORM_SECRET (recommended, ≥ 32 chars) is used when set. Otherwise keys are derived from
 * JWT_SECRET with HKDF and distinct labels, so a tenant session token can never verify as a
 * platform token and vice versa.
 */
function rootSecret(): string {
  const usable = (v?: string) => Boolean(v && v.length >= 32 && !KNOWN_PUBLIC_SECRETS.has(v));
  const platform = process.env.PLATFORM_SECRET?.trim();
  if (usable(platform)) return platform!;
  const jwt = process.env.JWT_SECRET?.trim();
  if (usable(jwt)) return jwt!;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Server misconfigured: set PLATFORM_SECRET (or JWT_SECRET) to a private random value of at least 32 characters."
    );
  }
  // Development only.
  if (!globalThis.__stacklyraDevPlatformSecret) {
    globalThis.__stacklyraDevPlatformSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalThis.__stacklyraDevPlatformSecret;
}

declare global {
  // eslint-disable-next-line no-var
  var __stacklyraDevPlatformSecret: string | undefined;
}

function deriveKey(label: string): Buffer {
  return Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(rootSecret()), Buffer.from("stacklyra-platform"), Buffer.from(label), 32)
  );
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url). Used for TOTP secrets at rest. */
export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey("totp-secret-v1"), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), enc.toString("base64url")].join(".");
}

/** The stored 2FA secret can't be decrypted: almost always because PLATFORM_SECRET / JWT_SECRET changed. */
export class SecretKeyMismatchError extends Error {
  constructor() {
    super("Stored 2FA secret cannot be decrypted with the current server key.");
    this.name = "SecretKeyMismatchError";
  }
}

export function decryptSecret(sealed: string): string {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new SecretKeyMismatchError();
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey("totp-secret-v1"), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new SecretKeyMismatchError();
  }
}

const TENANT_SECRET_PREFIX = "enc:v1.";

/**
 * Encrypts per-tenant API secrets (e.g. PRA/FBR Bearer tokens) at rest with AES-256-GCM
 * under a dedicated HKDF key (`tenant-secret-v1`). Idempotent if already sealed.
 */
export function encryptTenantSecret(plain: string): string {
  const trimmed = String(plain || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith(TENANT_SECRET_PREFIX)) return trimmed;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey("tenant-secret-v1"), iv);
  const enc = Buffer.concat([cipher.update(trimmed, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${TENANT_SECRET_PREFIX}${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

/**
 * Decrypts a tenant API secret stored with `encryptTenantSecret`.
 * Transparently returns legacy plaintext values (those without `enc:v1.` prefix).
 */
export function decryptTenantSecret(stored: string | undefined | null): string {
  const trimmed = String(stored || "").trim();
  if (!trimmed) return "";
  if (!trimmed.startsWith(TENANT_SECRET_PREFIX)) return trimmed;
  const rest = trimmed.slice(TENANT_SECRET_PREFIX.length);
  const [iv, tag, data] = rest.split(".");
  if (!iv || !tag || !data) return "";
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey("tenant-secret-v1"), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

/** Opaque random token (session cookies). Only its hash is stored. */
export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

/** HMAC-signed short-lived payload (the half-finished login between password and 2FA). */
export function signPayload(payload: object): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", deriveKey("login-challenge-v1")).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyPayload<T>(token: string | undefined): T | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = crypto.createHmac("sha256", deriveKey("login-challenge-v1")).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

/** 10 one-time recovery codes like "k7m2q-9xw4p" (lowercase, no look-alike characters). */
export function generateRecoveryCodes(count = 10): string[] {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: count }, () => {
    const bytes = crypto.randomBytes(10);
    const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

export function normalizeRecoveryCode(code: string): string {
  return String(code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function hashRecoveryCode(code: string): string {
  return sha256(`recovery:${normalizeRecoveryCode(code)}`);
}
