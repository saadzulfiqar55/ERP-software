import { cookies, headers } from "next/headers";
import { getReadyDatabase } from "@/lib/db";
import { jsonParam, runQuery } from "@/lib/postgres";
import { randomToken, sha256, signPayload, verifyPayload } from "@/lib/platform-crypto";

/**
 * Platform administration (the StackLyra operator console at /platform-admin).
 *
 * Deliberately separate from tenant workspaces:
 *  - its own accounts table (not tenant users), its own cookie and signing keys;
 *  - opaque server-side sessions (revocable, idle and absolute expiry) instead of a JWT;
 *  - mandatory TOTP two-factor authentication;
 *  - host-only, SameSite=Strict cookies, so they are never sent by other sites or subdomains.
 * A tenant session grants no platform powers and a platform session grants no tenant access.
 */

export const PLATFORM_SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000;
export const PLATFORM_SESSION_IDLE_MS = 30 * 60 * 1000;
export const PLATFORM_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const PLATFORM_MAX_FAILED = 5;
export const PLATFORM_LOCKOUT_MS = 15 * 60 * 1000;

const isProd = () => process.env.NODE_ENV === "production";
// `__Host-` cookies must be Secure, Path=/ and have no Domain: browsers then refuse to let any
// subdomain set or overwrite them. Plain names in development (http://localhost).
export const platformSessionCookie = () => (isProd() ? "__Host-sl_platform" : "sl_platform");
export const platformChallengeCookie = () => (isProd() ? "__Host-sl_platform_login" : "sl_platform_login");

export function platformCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: isProd(),
    sameSite: "strict" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export class PlatformHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "PlatformHttpError";
  }
}

export interface PlatformAdmin {
  id: string;
  username: string;
  email: string;
  name: string;
  passwordHash: string;
  totpSecretEnc: string | null;
  totpEnabled: boolean;
  totpLastStep: number | null;
  recoveryCodes: string[];
  failedAttempts: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
}

function rowToAdmin(r: Record<string, unknown>): PlatformAdmin {
  const codes = r.recovery_codes;
  return {
    id: String(r.id),
    username: String(r.username),
    email: String(r.email),
    name: String(r.name),
    passwordHash: String(r.password_hash),
    totpSecretEnc: (r.totp_secret_enc as string) || null,
    totpEnabled: Boolean(r.totp_enabled),
    totpLastStep: r.totp_last_step === null || r.totp_last_step === undefined ? null : Number(r.totp_last_step),
    recoveryCodes: Array.isArray(codes) ? (codes as string[]) : typeof codes === "string" ? JSON.parse(codes) : [],
    failedAttempts: Number(r.failed_attempts) || 0,
    lockedUntil: r.locked_until ? new Date(r.locked_until as string) : null,
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at as string) : null,
  };
}

const ADMIN_COLUMNS =
  "id, username, email, name, password_hash, totp_secret_enc, totp_enabled, totp_last_step, recovery_codes, failed_attempts, locked_until, last_login_at";

// ---------------------------------------------------------------------------------------------
// Request metadata
// ---------------------------------------------------------------------------------------------

export async function requestMeta(): Promise<{ ip: string; userAgent: string }> {
  const h = await headers();
  const ip =
    h.get("x-real-ip")?.trim() ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  return { ip: ip.slice(0, 64), userAgent: (h.get("user-agent") || "").slice(0, 200) };
}

/**
 * CSRF defence in depth (cookies are already SameSite=Strict): state-changing platform requests
 * must come from this site's own pages.
 */
export async function assertSameOrigin(request: Request): Promise<void> {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!origin || !host) throw new PlatformHttpError(403, "Request blocked.");
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new PlatformHttpError(403, "Request blocked.");
  }
  if (originHost !== host) throw new PlatformHttpError(403, "Request blocked.");
}

// ---------------------------------------------------------------------------------------------
// Admin accounts
// ---------------------------------------------------------------------------------------------

export async function countPlatformAdmins(): Promise<number> {
  const sql = await getReadyDatabase();
  const rows = await runQuery(sql, `SELECT count(*)::int AS n FROM stacklyra_platform_admins`);
  return Number(rows[0]?.n) || 0;
}

export async function findPlatformAdminByLogin(identifier: string): Promise<PlatformAdmin | null> {
  const sql = await getReadyDatabase();
  const id = identifier.trim().toLowerCase();
  const rows = await runQuery(
    sql,
    `SELECT ${ADMIN_COLUMNS} FROM stacklyra_platform_admins WHERE lower(username) = $1 OR lower(email) = $1 LIMIT 1`,
    [id]
  );
  return rows[0] ? rowToAdmin(rows[0]) : null;
}

export async function findPlatformAdminById(id: string): Promise<PlatformAdmin | null> {
  const sql = await getReadyDatabase();
  const rows = await runQuery(sql, `SELECT ${ADMIN_COLUMNS} FROM stacklyra_platform_admins WHERE id = $1`, [id]);
  return rows[0] ? rowToAdmin(rows[0]) : null;
}

/**
 * Creates the first platform admin. Refuses if any admin already exists (checked in the same
 * statement, so two concurrent first logins cannot both create one).
 */
export async function createFirstPlatformAdmin(input: {
  username: string;
  email: string;
  name: string;
  passwordHash: string;
}): Promise<PlatformAdmin | null> {
  const sql = await getReadyDatabase();
  const id = `padm-${randomToken(9)}`;
  const rows = await runQuery(
    sql,
    `INSERT INTO stacklyra_platform_admins (id, username, email, name, password_hash)
     SELECT $1, $2, $3, $4, $5
     WHERE NOT EXISTS (SELECT 1 FROM stacklyra_platform_admins)
     RETURNING ${ADMIN_COLUMNS}`,
    [id, input.username.toLowerCase(), input.email.toLowerCase(), input.name, input.passwordHash]
  );
  return rows[0] ? rowToAdmin(rows[0]) : null;
}

export async function recordPlatformLoginFailure(adminId: string): Promise<{ locked: boolean }> {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `UPDATE stacklyra_platform_admins SET
       failed_attempts = CASE WHEN failed_attempts + 1 >= $2 THEN 0 ELSE failed_attempts + 1 END,
       locked_until = CASE WHEN failed_attempts + 1 >= $2 THEN now() + ($3 || ' milliseconds')::interval ELSE locked_until END
     WHERE id = $1
     RETURNING locked_until`,
    [adminId, PLATFORM_MAX_FAILED, String(PLATFORM_LOCKOUT_MS)]
  );
  const until = rows[0]?.locked_until ? new Date(rows[0].locked_until as string) : null;
  return { locked: Boolean(until && until.getTime() > Date.now()) };
}

/**
 * P1-11: Executes a platform admin credential or 2FA verification under a row-level FOR UPDATE
 * lock so concurrent guesses cannot race past the lockout counter, and all row updates run
 * on the same transaction connection (zero self-deadlock).
 */
export async function withPlatformAdminAuthLock<T>(
  adminId: string,
  fn: (
    admin: PlatformAdmin,
    ops: {
      recordFailure: () => Promise<{ locked: boolean }>;
      claimTotpStep: (step: number) => Promise<boolean>;
      consumeRecoveryCode: (codeHash: string) => Promise<number | null>;
    }
  ) => Promise<T>
): Promise<T | null> {
  const sql = await getReadyDatabase();
  return sql.begin(async (tx) => {
    const rows = await runQuery(
      tx,
      `SELECT ${ADMIN_COLUMNS} FROM stacklyra_platform_admins WHERE id = $1 FOR UPDATE`,
      [adminId]
    );
    if (!rows[0]) return null;
    const admin = rowToAdmin(rows[0]);
    const ops = {
      recordFailure: async (): Promise<{ locked: boolean }> => {
        const updated = await runQuery(
          tx,
          `UPDATE stacklyra_platform_admins SET
             failed_attempts = CASE WHEN failed_attempts + 1 >= $2 THEN 0 ELSE failed_attempts + 1 END,
             locked_until = CASE WHEN failed_attempts + 1 >= $2 THEN now() + ($3 || ' milliseconds')::interval ELSE locked_until END
           WHERE id = $1
           RETURNING locked_until`,
          [adminId, PLATFORM_MAX_FAILED, String(PLATFORM_LOCKOUT_MS)]
        );
        const until = updated[0]?.locked_until ? new Date(updated[0].locked_until as string) : null;
        return { locked: Boolean(until && until.getTime() > Date.now()) };
      },
      claimTotpStep: async (step: number): Promise<boolean> => {
        const updated = await runQuery(
          tx,
          `UPDATE stacklyra_platform_admins
             SET totp_last_step = $2::bigint
           WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2::bigint)
           RETURNING id`,
          [adminId, String(step)]
        );
        return updated.length > 0;
      },
      consumeRecoveryCode: async (codeHash: string): Promise<number | null> => {
        if (!admin.recoveryCodes.includes(codeHash)) return null;
        const remaining = admin.recoveryCodes.filter((h) => h !== codeHash);
        await runQuery(
          tx,
          `UPDATE stacklyra_platform_admins SET recovery_codes = $2::jsonb WHERE id = $1`,
          [adminId, jsonParam(remaining)]
        );
        return remaining.length;
      },
    };
    return fn(admin, ops);
  });
}

export async function updatePlatformAdmin(
  adminId: string,
  fields: Partial<{
    totpSecretEnc: string | null;
    totpEnabled: boolean;
    totpLastStep: number | null;
    recoveryCodes: string[];
    failedAttempts: number;
    lockedUntil: null;
    lastLoginAt: "now";
    passwordHash: string;
  }>
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [adminId];
  const add = (col: string, value: unknown, cast = "") => {
    params.push(value);
    sets.push(`${col} = $${params.length}${cast}`);
  };
  if ("totpSecretEnc" in fields) add("totp_secret_enc", fields.totpSecretEnc);
  if ("totpEnabled" in fields) add("totp_enabled", fields.totpEnabled);
  if ("totpLastStep" in fields) add("totp_last_step", fields.totpLastStep === null ? null : String(fields.totpLastStep), "::bigint");
  if ("recoveryCodes" in fields) add("recovery_codes", jsonParam(fields.recoveryCodes), "::jsonb");
  if ("failedAttempts" in fields) add("failed_attempts", fields.failedAttempts);
  if ("lockedUntil" in fields) sets.push("locked_until = NULL");
  if ("lastLoginAt" in fields) sets.push("last_login_at = now()");
  if ("passwordHash" in fields) add("password_hash", fields.passwordHash);
  if (sets.length === 0) return;
  const sql = await getReadyDatabase();
  await runQuery(sql, `UPDATE stacklyra_platform_admins SET ${sets.join(", ")} WHERE id = $1`, params);
}

/**
 * Atomically records a used TOTP step: succeeds only if the step is newer than the last one,
 * so the same code cannot be replayed even by two simultaneous requests.
 */
export async function claimTotpStep(adminId: string, step: number): Promise<boolean> {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `UPDATE stacklyra_platform_admins SET totp_last_step = $2::bigint
     WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2::bigint)
     RETURNING id`,
    [adminId, String(step)]
  );
  return rows.length === 1;
}

/** Atomically consumes one recovery code (by hash). */
export async function consumeRecoveryCode(adminId: string, codeHash: string): Promise<number | null> {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `UPDATE stacklyra_platform_admins
     SET recovery_codes = recovery_codes - $2
     WHERE id = $1 AND recovery_codes ? $2
     RETURNING jsonb_array_length(recovery_codes) AS remaining`,
    [adminId, codeHash]
  );
  return rows[0] ? Number(rows[0].remaining) : null;
}

// ---------------------------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------------------------

export async function platformAudit(event: string, adminId: string | null, details = ""): Promise<void> {
  try {
    const { ip } = await requestMeta();
    const sql = await getReadyDatabase();
    await runQuery(
      sql,
      `INSERT INTO stacklyra_platform_audit (admin_id, event, ip, details) VALUES ($1, $2, $3, $4)`,
      [adminId, event, ip, details.slice(0, 1000)]
    );
  } catch (err) {
    console.error("[platform] audit write failed:", err);
  }
}

export async function listPlatformAudit(limit = 50) {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `SELECT a.id, a.at, a.event, a.ip, a.details, p.username
     FROM stacklyra_platform_audit a LEFT JOIN stacklyra_platform_admins p ON p.id = a.admin_id
     ORDER BY a.at DESC LIMIT $1`,
    [limit]
  );
  return rows.map((r) => ({
    id: String(r.id),
    at: new Date(r.at as string).toISOString(),
    event: String(r.event),
    ip: String(r.ip || ""),
    details: String(r.details || ""),
    username: r.username ? String(r.username) : null,
  }));
}

// ---------------------------------------------------------------------------------------------
// Login challenge (between password and 2FA)
// ---------------------------------------------------------------------------------------------

export interface LoginChallenge {
  aid: string;
  stage: "TOTP" | "ENROLL";
  /** Encrypted pending TOTP secret during enrollment. */
  sec?: string;
  exp: number;
  n: string;
}

export function issueChallenge(adminId: string, stage: LoginChallenge["stage"], sealedSecret?: string): string {
  return signPayload({
    aid: adminId,
    stage,
    sec: sealedSecret,
    exp: Date.now() + PLATFORM_CHALLENGE_TTL_MS,
    n: randomToken(8),
  } satisfies LoginChallenge);
}

export async function readChallenge(): Promise<LoginChallenge | null> {
  const store = await cookies();
  const c = verifyPayload<LoginChallenge>(store.get(platformChallengeCookie())?.value);
  if (!c || typeof c.exp !== "number" || c.exp < Date.now()) return null;
  return c;
}

// ---------------------------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------------------------

export async function createPlatformSession(adminId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + PLATFORM_SESSION_ABSOLUTE_MS);
  const { ip, userAgent } = await requestMeta();
  const sql = await getReadyDatabase();
  await runQuery(
    sql,
    `INSERT INTO stacklyra_platform_sessions (token_hash, admin_id, expires_at, ip, user_agent)
     VALUES ($1, $2, $3::timestamptz, $4, $5)`,
    [sha256(token), adminId, expiresAt.toISOString(), ip, userAgent]
  );
  // Opportunistic cleanup of long-dead sessions.
  if (Math.random() < 0.05) {
    void runQuery(sql, `DELETE FROM stacklyra_platform_sessions WHERE expires_at < now() - interval '7 days'`).catch(() => undefined);
  }
  return { token, expiresAt };
}

export interface PlatformSession {
  admin: PlatformAdmin;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
}

/** Validates the session cookie (revocation, absolute and idle expiry) and refreshes activity. */
export async function readPlatformSession(): Promise<PlatformSession | null> {
  const store = await cookies();
  const token = store.get(platformSessionCookie())?.value;
  if (!token || token.length < 20 || token.length > 100) return null;
  const tokenHash = sha256(token);
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `UPDATE stacklyra_platform_sessions SET last_seen_at = now()
     WHERE token_hash = $1
       AND revoked_at IS NULL
       AND expires_at > now()
       AND last_seen_at > now() - ($2 || ' milliseconds')::interval
     RETURNING admin_id, created_at, expires_at`,
    [tokenHash, String(PLATFORM_SESSION_IDLE_MS)]
  );
  if (!rows[0]) return null;
  const admin = await findPlatformAdminById(String(rows[0].admin_id));
  if (!admin || !admin.totpEnabled) return null;
  return {
    admin,
    tokenHash,
    createdAt: new Date(rows[0].created_at as string).toISOString(),
    expiresAt: new Date(rows[0].expires_at as string).toISOString(),
  };
}

export async function requirePlatformSession(): Promise<PlatformSession> {
  const session = await readPlatformSession();
  if (!session) throw new PlatformHttpError(401, "Platform sign-in required.");
  return session;
}

export async function revokePlatformSession(tokenHash: string): Promise<void> {
  const sql = await getReadyDatabase();
  await runQuery(sql, `UPDATE stacklyra_platform_sessions SET revoked_at = now() WHERE token_hash = $1`, [tokenHash]);
}

export async function revokeAllPlatformSessions(adminId: string): Promise<number> {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `UPDATE stacklyra_platform_sessions SET revoked_at = now()
     WHERE admin_id = $1 AND revoked_at IS NULL RETURNING token_hash`,
    [adminId]
  );
  return rows.length;
}

export async function listPlatformSessions(adminId: string) {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `SELECT token_hash, created_at, last_seen_at, expires_at, ip, user_agent
     FROM stacklyra_platform_sessions
     WHERE admin_id = $1 AND revoked_at IS NULL AND expires_at > now()
       AND last_seen_at > now() - ($2 || ' milliseconds')::interval
     ORDER BY last_seen_at DESC LIMIT 20`,
    [adminId, String(PLATFORM_SESSION_IDLE_MS)]
  );
  return rows.map((r) => ({
    id: String(r.token_hash).slice(0, 12),
    createdAt: new Date(r.created_at as string).toISOString(),
    lastSeenAt: new Date(r.last_seen_at as string).toISOString(),
    ip: String(r.ip || ""),
    userAgent: String(r.user_agent || ""),
  }));
}

// ---------------------------------------------------------------------------------------------
// Permanent erase of a workspace
// ---------------------------------------------------------------------------------------------

const TENANT_TABLES = [
  "stacklyra_tenant_sessions",
  "stacklyra_idempotency",
  "stacklyra_goods_receipts",
  "stacklyra_purchase_orders",
  "stacklyra_session_audit_logs",
  "stacklyra_immutable_audit_logs",
  "stacklyra_ledger_entries",
  "stacklyra_orders",
  "stacklyra_invoices",
  "stacklyra_parties",
  "stacklyra_products",
  "stacklyra_cashier_shifts",
  "stacklyra_fiscal_periods",
  "stacklyra_document_counters",
  "stacklyra_users",
];

/**
 * Deletes every row belonging to a workspace, then the workspace itself, in one transaction.
 * The append-only triggers allow these deletes only because `stacklyra.erase_tenant` is set to
 * this tenant for the duration of the transaction.
 */
export async function eraseWorkspaceData(tenantId: string): Promise<Record<string, number>> {
  const sql = await getReadyDatabase();
  const counts: Record<string, number> = {};
  await sql.begin(async (tx) => {
    await runQuery(tx, `SELECT set_config('stacklyra.erase_tenant', $1, true), set_config('statement_timeout', '120s', true)`, [tenantId]);
    await runQuery(tx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`stacklyra:tenant:${tenantId}`]);
    for (const table of TENANT_TABLES) {
      const rows = await runQuery(tx, `DELETE FROM ${table} WHERE tenant_id = $1 RETURNING 1`, [tenantId]);
      counts[table.replace("stacklyra_", "")] = rows.length;
    }
    const t = await runQuery(tx, `DELETE FROM stacklyra_tenants WHERE id = $1 RETURNING 1`, [tenantId]);
    counts.tenants = t.length;
  });
  return counts;
}
