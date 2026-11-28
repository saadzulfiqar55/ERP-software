import { headers } from "next/headers";
import { getReadyDatabase } from "@/lib/db";
import { randomToken, sha256 } from "@/lib/platform-crypto";
import { runQuery } from "@/lib/postgres";

/**
 * Server-side records for workspace (tenant) logins.
 *
 * The session cookie is still a signed token, but it is only valid while its session row is
 * active: signing out, "sign out other devices", a password change, a PIN reset, removing a
 * staff profile, or an owner's "sign out" revokes the row and the cookie stops working.
 *
 * To avoid a database round trip on every request, each server instance remembers a validity
 * check for VALIDITY_CACHE_MS. A revocation therefore applies immediately on the instance that
 * made it and within that window everywhere else.
 */

const VALIDITY_CACHE_MS = 15_000;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
const CACHE_MAX = 5000;

// Keyed by session + tenant + user: a result for one combination never answers for another
// (so a token naming a different tenant or user can neither borrow a "valid" nor poison the
// real session's entry).
const validity = new Map<string, { ok: boolean; until: number }>();
const cacheKey = (sidHash: string, tenantId: string, userId: string) => `${sidHash}|${tenantId}|${userId}`;

function remember(key: string, ok: boolean) {
  if (validity.size >= CACHE_MAX) {
    const oldest = validity.keys().next().value;
    if (oldest) validity.delete(oldest);
  }
  validity.set(key, { ok, until: Date.now() + VALIDITY_CACHE_MS });
}

/** Drops every cached answer for a session, so its revocation applies on this instance at once. */
function forget(sidHash: string) {
  const prefix = `${sidHash}|`;
  for (const key of validity.keys()) if (key.startsWith(prefix)) validity.delete(key);
}

async function requestMeta() {
  try {
    const h = await headers();
    const ip = h.get("x-real-ip")?.trim() || h.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    return { ip: ip.slice(0, 64), userAgent: (h.get("user-agent") || "").slice(0, 200) };
  } catch {
    return { ip: "unknown", userAgent: "" };
  }
}

/** Records a new login and returns its session id (to embed in the signed cookie as `sid`). */
export async function issueTenantSession(input: {
  tenantId: string;
  userId: string;
  ttlSeconds: number;
  authMethod: string;
}): Promise<string> {
  const sid = `ses_${randomToken(18)}`;
  const { ip, userAgent } = await requestMeta();
  const sql = await getReadyDatabase();
  await runQuery(
    sql,
    `INSERT INTO stacklyra_tenant_sessions (sid_hash, tenant_id, user_id, expires_at, ip, user_agent, auth_method)
     VALUES ($1, $2, $3, now() + ($4 || ' seconds')::interval, $5, $6, $7)`,
    [sha256(sid), input.tenantId, input.userId, String(input.ttlSeconds), ip, userAgent, input.authMethod]
  );
  remember(cacheKey(sha256(sid), input.tenantId, input.userId), true);
  if (Math.random() < 0.02) {
    void runQuery(
      sql,
      `DELETE FROM stacklyra_tenant_sessions WHERE expires_at < now() - interval '30 days'`
    ).catch(() => undefined);
  }
  return sid;
}

/** True while the session exists for this tenant + user, is not revoked and has not expired. */
export async function isTenantSessionActive(sid: string, tenantId: string, userId: string): Promise<boolean> {
  if (!sid || !sid.startsWith("ses_")) return false; // tokens issued before sessions were tracked
  const sidHash = sha256(sid);
  const key = cacheKey(sidHash, tenantId, userId);
  const cached = validity.get(key);
  if (cached && cached.until > Date.now()) return cached.ok;

  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `SELECT (revoked_at IS NULL AND expires_at > now()) AS ok,
            last_seen_at < now() - ($4 || ' milliseconds')::interval AS stale
     FROM stacklyra_tenant_sessions
     WHERE sid_hash = $1 AND tenant_id = $2 AND user_id = $3`,
    [sidHash, tenantId, userId, String(TOUCH_INTERVAL_MS)]
  );
  const ok = Boolean(rows[0]?.ok);
  remember(key, ok);
  if (ok && rows[0]?.stale) {
    await runQuery(sql, `UPDATE stacklyra_tenant_sessions SET last_seen_at = now() WHERE sid_hash = $1`, [sidHash]).catch(
      () => undefined
    );
  }
  return ok;
}

export async function revokeTenantSession(sid: string, reason: string): Promise<void> {
  if (!sid) return;
  const sidHash = sha256(sid);
  forget(sidHash);
  const sql = await getReadyDatabase();
  await runQuery(
    sql,
    `UPDATE stacklyra_tenant_sessions SET revoked_at = now(), revoked_reason = $2
     WHERE sid_hash = $1 AND revoked_at IS NULL`,
    [sidHash, reason]
  );
}

/** Revokes every active session of a user, optionally keeping one (the caller's). Returns count. */
export async function revokeUserSessions(
  tenantId: string,
  userId: string,
  reason: string,
  keepSid?: string
): Promise<number> {
  const keepHash = keepSid ? sha256(keepSid) : "";
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `UPDATE stacklyra_tenant_sessions SET revoked_at = now(), revoked_reason = $3
     WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now() AND sid_hash <> $4
     RETURNING sid_hash`,
    [tenantId, userId, reason, keepHash]
  );
  for (const r of rows) forget(String(r.sid_hash));
  return rows.length;
}

export interface TenantSessionView {
  id: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ip: string;
  userAgent: string;
  authMethod: string;
}

export async function listUserSessions(tenantId: string, userId: string, currentSid?: string): Promise<TenantSessionView[]> {
  const currentHash = currentSid ? sha256(currentSid) : "";
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `SELECT sid_hash, created_at, last_seen_at, expires_at, ip, user_agent, auth_method
     FROM stacklyra_tenant_sessions
     WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY last_seen_at DESC LIMIT 25`,
    [tenantId, userId]
  );
  return rows.map((r) => ({
    id: String(r.sid_hash).slice(0, 12),
    current: String(r.sid_hash) === currentHash,
    createdAt: new Date(r.created_at as string).toISOString(),
    lastSeenAt: new Date(r.last_seen_at as string).toISOString(),
    expiresAt: new Date(r.expires_at as string).toISOString(),
    ip: String(r.ip || ""),
    userAgent: String(r.user_agent || ""),
    authMethod: String(r.auth_method || ""),
  }));
}

/** Active session counts per user in a workspace (for the staff list). */
export async function countActiveSessionsByUser(tenantId: string): Promise<Record<string, number>> {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `SELECT user_id, count(*)::int AS n FROM stacklyra_tenant_sessions
     WHERE tenant_id = $1 AND revoked_at IS NULL AND expires_at > now()
     GROUP BY user_id`,
    [tenantId]
  );
  return Object.fromEntries(rows.map((r) => [String(r.user_id), Number(r.n)]));
}

/** Signs every user of a workspace out (used when the platform pauses or deletes it). */
export async function revokeAllTenantSessions(tenantId: string, reason: string): Promise<number> {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `UPDATE stacklyra_tenant_sessions SET revoked_at = now(), revoked_reason = $2
     WHERE tenant_id = $1 AND revoked_at IS NULL AND expires_at > now()
     RETURNING sid_hash`,
    [tenantId, reason]
  );
  for (const r of rows) forget(String(r.sid_hash));
  return rows.length;
}
