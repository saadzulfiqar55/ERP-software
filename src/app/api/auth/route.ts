import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { mapDataLayerError, withTransaction } from "@/core/db";
import { cookies } from "next/headers";
import { DEFAULT_TENANT_ID } from "@/core/audit";
import { readVerifiedJwtCookie, sanitizeUserForClient } from "@/core/auth";
import {
  issueTenantSession,
  listUserSessions,
  revokeTenantSession,
  revokeUserSessions,
} from "@/core/auth/sessions";
import { sanitizeNoSqlPayload } from "@/core/validation";
import { findUserAcrossTenantsAsync, readTenantAuthView } from "@/lib/db";
import { signJwt } from "@/lib/auth-jwt";
import {
  assertTenantMutationOrigin,
  buildClearCookieOptions,
  buildSessionCookieOptions,
  STACKLYRA_CONFIG,
} from "@/lib/config";
import {
  hashPassword,
  migrateLegacyPins,
  timingSafeEqualStrings,
  verifyPassword,
  verifyPin,
} from "@/lib/password";
import { ActiveSession, SessionAuditLog } from "@/lib/types";

export const dynamic = "force-dynamic";

// Hash of a random value: checked on unknown accounts so they take as long as real ones.
const TIMING_DUMMY_HASH = hashPassword(`timing-${Date.now()}-${Math.random()}`);

// Sliding-window brute-force protection for failed login attempts
const MAX_FAILED_ATTEMPTS = 8;
const WINDOW_MS = 5 * 60 * 1000;
// Persistent per-profile lockout (stored on the user record)
const MAX_PROFILE_FAILED_ATTEMPTS = 5;
const PROFILE_LOCKOUT_MS = 15 * 60 * 1000;
const failedLoginStore = new Map<string, { count: number; resetAt: number }>();

function getClientKey(request: Request, identifier: string): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  const ip = forwarded || realIp || "local";
  return `${ip}:${identifier || "unknown"}`;
}

function isRateLimited(key: string): boolean {
  const entry = failedLoginStore.get(key);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    failedLoginStore.delete(key);
    return false;
  }
  return entry.count >= MAX_FAILED_ATTEMPTS;
}

function recordFailedAttempt(key: string): void {
  const now = Date.now();
  const existing = failedLoginStore.get(key);
  if (!existing || now > existing.resetAt) {
    failedLoginStore.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

function clearFailedAttempts(key: string): void {
  failedLoginStore.delete(key);
}

export async function GET(request: Request) {
  try {
    if (new URL(request.url).searchParams.get("view") === "sessions") {
      const verified = await readVerifiedJwtCookie();
      if (!verified) {
        return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      }
      const { decoded } = verified;
      return NextResponse.json({
        sessions: await listUserSessions(decoded.tid, decoded.sub, decoded.sid),
      });
    }
    return await handleGet();
  } catch (err) {
    const dataLayer = mapDataLayerError(err);
    if (dataLayer) {
      return NextResponse.json(dataLayer.body, { status: dataLayer.status });
    }
    console.error("[api] GET failed:", err);
    return NextResponse.json({ error: "Request failed." }, { status: 500 });
  }
}

async function handleGet() {
  const verified = await readVerifiedJwtCookie();

  if (!verified) {
    return NextResponse.json({
      authenticated: false,
      user: null,
      tenant: null,
      activeSession: null,
      sessionAuditLogs: [],
    });
  }

  const { token, decoded } = verified;
  const tenantId = decoded.tid || DEFAULT_TENANT_ID;
  const db = await readTenantAuthView(tenantId);
  if (db.tenant.status === "PAUSED" || db.tenant.status === "DELETED") {
    return NextResponse.json(
      {
        authenticated: false,
        user: null,
        tenant: null,
        activeSession: null,
        sessionAuditLogs: [],
        error: "This workspace is not active. Contact StackLyra support.",
      },
      { status: 403 }
    );
  }
  const user = db.users.find((u) => u.id === decoded.sub) || null;

  if (!user) {
    return NextResponse.json({
      authenticated: false,
      user: null,
      tenant: null,
      activeSession: null,
      sessionAuditLogs: [],
    });
  }

  const visibleSessionLogs =
    user.role === "ADMIN"
      ? db.sessionAuditLogs
      : (db.sessionAuditLogs || []).filter((l) => l.userId === user.id);

  const sessionView: ActiveSession = {
    sessionId: decoded.sid,
    tenantId: db.tenant.id,
    tenantSlug: db.tenant.slug,
    branchId: user.branchId,
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    membershipRole: user.membershipRole,
    isPlatformAdmin: false,
    userTitle: user.title,
    email: user.email,
    authMethod: decoded.authMethod,
    issuedAt: new Date(decoded.iat * 1000).toISOString(),
    expiresAt: new Date(decoded.exp * 1000).toISOString(),
    lastHeartbeatAt: new Date().toISOString(),
    jwtTokenPreview: `${token.slice(0, 28)}...${token.slice(-16)}`,
  };

  return NextResponse.json({
    authenticated: true,
    user: sanitizeUserForClient(user, user),
    tenant: db.tenant,
    decodedJwt: decoded,
    activeSession: sessionView,
    sessionAuditLogs: visibleSessionLogs,
  });
}

export async function POST(request: Request) {
  try {
    const originBlocked = assertTenantMutationOrigin(request);
    if (originBlocked) return originBlocked;

    const rawBody = await request.json();
    const body = sanitizeNoSqlPayload(rawBody);
    const cookieStore = await cookies();

    // 1. LOGOUT / CLEAR CALLER COOKIE
    if (body.action === "LOGOUT_OTHERS") {
      const verified = await readVerifiedJwtCookie();
      if (!verified) {
        return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      }
      const { decoded } = verified;
      const count = await revokeUserSessions(decoded.tid, decoded.sub, "SIGNED_OUT_OTHERS", decoded.sid);
      return NextResponse.json({
        revoked: count,
        sessions: await listUserSessions(decoded.tid, decoded.sub, decoded.sid),
      });
    }

    if (body.action === "LOGOUT") {
      const verified = await readVerifiedJwtCookie();
      if (verified) {
        try {
          await revokeTenantSession(verified.decoded.sid, "SIGNED_OUT");
        } catch (revokeErr) {
          console.error("[auth] session revoke failed:", revokeErr);
        }
        // Signing out must always clear the cookie, even if the audit write fails.
        try {
        const { decoded } = verified;
        const db = await readTenantAuthView(decoded.tid || DEFAULT_TENANT_ID);
        const actor = db.users.find((u) => u.id === decoded.sub);

        if (actor) {
          const logEntry: SessionAuditLog = {
            id: `audit-${crypto.randomUUID()}`,
            tenantId: db.tenant.id,
            timestamp: new Date().toISOString(),
            event: "LOGOUT",
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            details: `Signed out cleanly from workspace "${db.tenant.slug}".`,
          };
          await withTransaction(
            (txDb) => {
              txDb.sessionAuditLogs = [logEntry, ...txDb.sessionAuditLogs.slice(0, 29)];
            },
            undefined,
            db.tenant.id,
            { readBack: false }
          );
        }
        } catch (logoutErr) {
          console.error("[auth] logout audit write failed:", logoutErr);
        }
      }

      const clearOpts = buildClearCookieOptions();
      cookieStore.set(STACKLYRA_CONFIG.cookieName, "", clearOpts);
      cookieStore.set(STACKLYRA_CONFIG.legacyCookieName, "", clearOpts);
      return NextResponse.json({
        authenticated: false,
        activeSession: null,
        sessionAuditLogs: [],
      });
    }

    // 2. REFRESH / EXTEND CALLER SESSION (+12 HOURS)
    if (body.action === "REFRESH_SESSION") {
      const verified = await readVerifiedJwtCookie();
      if (!verified) {
        return NextResponse.json(
          { error: "No active session to refresh" },
          { status: 401 }
        );
      }
      const { decoded } = verified;
      const db = await readTenantAuthView(decoded.tid || DEFAULT_TENANT_ID);
      if (db.tenant.status === "PAUSED" || db.tenant.status === "DELETED") {
        await revokeTenantSession(decoded.sid, "WORKSPACE_INACTIVE").catch(() => undefined);
        const clearOpts = buildClearCookieOptions();
        cookieStore.set(STACKLYRA_CONFIG.cookieName, "", clearOpts);
        cookieStore.set(STACKLYRA_CONFIG.legacyCookieName, "", clearOpts);
        return NextResponse.json(
          { error: "This workspace is not active. Contact StackLyra support." },
          { status: 403 }
        );
      }
      const user = db.users.find((u) => u.id === decoded.sub);
      if (!user) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }

      const sessionId = await issueTenantSession({
        tenantId: db.tenant.id,
        userId: user.id,
        ttlSeconds: 12 * 60 * 60,
        authMethod: decoded.authMethod,
      });
      await revokeTenantSession(decoded.sid, "REFRESHED");
      const { token: refreshedToken, fullPayload } = signJwt(
        {
          sub: user.id,
          tid: db.tenant.id,
          tslug: db.tenant.slug,
          bid: user.branchId,
          name: user.name,
          role: user.role,
          membershipRole: user.membershipRole,
          isPlatformAdmin: false,
          email: user.email,
          sid: sessionId,
          authMethod: decoded.authMethod,
        },
        12 * 60 * 60
      );

      const updatedSession: ActiveSession = {
        sessionId,
        tenantId: db.tenant.id,
        tenantSlug: db.tenant.slug,
        branchId: user.branchId,
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        membershipRole: user.membershipRole,
        isPlatformAdmin: false,
        userTitle: user.title,
        email: user.email,
        authMethod: decoded.authMethod,
        issuedAt: new Date(fullPayload.iat * 1000).toISOString(),
        expiresAt: new Date(fullPayload.exp * 1000).toISOString(),
        lastHeartbeatAt: new Date().toISOString(),
        jwtTokenPreview: `${refreshedToken.slice(0, 28)}...${refreshedToken.slice(-16)}`,
      };

      const logEntry: SessionAuditLog = {
        id: `audit-${crypto.randomUUID()}`,
        tenantId: db.tenant.id,
        timestamp: new Date().toISOString(),
        event: "TOKEN_REFRESH",
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        details: `Refreshed HS256 JWT token for +12h shift.`,
      };

      await withTransaction(
        (txDb) => {
          txDb.sessionAuditLogs = [logEntry, ...txDb.sessionAuditLogs.slice(0, 29)];
        },
        undefined,
        db.tenant.id,
        { readBack: false }
      );

      cookieStore.set(
        STACKLYRA_CONFIG.cookieName,
        refreshedToken,
        buildSessionCookieOptions(12 * 60 * 60)
      );

      const nextLogs = [logEntry, ...db.sessionAuditLogs].slice(0, 30);
      return NextResponse.json({
        authenticated: true,
        user: sanitizeUserForClient(user, user),
        tenant: db.tenant,
        decodedJwt: fullPayload,
        activeSession: updatedSession,
        sessionAuditLogs:
          user.role === "ADMIN"
            ? nextLogs
            : nextLogs.filter((l) => l.userId === user.id),
      });
    }

    // 3. SIGN IN: workspace + username (or email) + password, for owners and staff alike.
    const requestedSlug =
      typeof body.tenantSlug === "string"
        ? body.tenantSlug.trim().toLowerCase().replace(/[^a-z0-9-]/g, "")
        : "";
    const identifier =
      typeof body.username === "string"
        ? body.username.trim().toLowerCase()
        : "";
    const providedPassword =
      typeof body.password === "string" ? body.password : "";
    if (!requestedSlug || !identifier || !providedPassword || providedPassword.length > 200) {
      return NextResponse.json(
        { error: "Enter your workspace ID, username and password." },
        { status: 400 }
      );
    }
    const GENERIC_ERROR = "Incorrect workspace, username or password.";
    const rateKey = getClientKey(request, `${requestedSlug}:${identifier}`);
    if (isRateLimited(rateKey)) {
      return NextResponse.json(
        {
          error:
            "Too many failed sign-in attempts. Please wait 5 minutes and try again.",
        },
        { status: 429 }
      );
    }

    const found = await findUserAcrossTenantsAsync({
      tenantSlug: requestedSlug,
      identifier,
    });
    // A deleted workspace behaves exactly like one that doesn't exist.
    const match = found && found.tenant.status !== "DELETED" ? found : null;

    if (!match) {
      recordFailedAttempt(rateKey);
      verifyPassword(providedPassword, TIMING_DUMMY_HASH); // same work as a real check
      return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
    }

    const { tenant: targetTenant, user: matchedUser, db } = match;

    // P0-6: Check lockout, verify credentials, and record any failure ATOMICALLY inside a
    // single tenant-locked transaction so parallel brute-force bursts cannot race past the
    // 5-attempt lockout threshold.
    const envAdminPassword = process.env.ADMIN_PASSWORD?.trim();
    const { result: authCheck } = await withTransaction(
      (txDb) => {
        const fresh = txDb.users.find((u) => u.id === matchedUser.id);
        if (!fresh) {
          return { outcome: "NOT_FOUND" as const };
        }
        const lockedUntilMs = fresh.lockedUntil ? Date.parse(fresh.lockedUntil) : 0;
        if (lockedUntilMs && lockedUntilMs > Date.now()) {
          const minutesLeft = Math.max(1, Math.ceil((lockedUntilMs - Date.now()) / 60_000));
          return { outcome: "LOCKED" as const, minutesLeft };
        }

        const envOverrideMatches =
          Boolean(envAdminPassword) &&
          txDb.tenant.id === DEFAULT_TENANT_ID &&
          fresh.id === "user-admin-1" &&
          !fresh.passwordUpdatedInDb &&
          timingSafeEqualStrings(providedPassword, envAdminPassword!);
        const passwordMatches = fresh.passwordHash
          ? verifyPassword(providedPassword, fresh.passwordHash)
          : Boolean(fresh.pinHash || fresh.pin) &&
            verifyPin(providedPassword.trim(), fresh);

        if (!envOverrideMatches && !passwordMatches) {
          const attempts = (fresh.failedLoginAttempts || 0) + 1;
          const shouldLock = attempts >= MAX_PROFILE_FAILED_ATTEMPTS;
          txDb.users = txDb.users.map((u) =>
            u.id === fresh.id
              ? {
                  ...u,
                  failedLoginAttempts: shouldLock ? 0 : attempts,
                  lockedUntil: shouldLock
                    ? new Date(Date.now() + PROFILE_LOCKOUT_MS).toISOString()
                    : u.lockedUntil,
                }
              : u
          );
          if (shouldLock) {
            const lockLog: SessionAuditLog = {
              id: `audit-${crypto.randomUUID()}`,
              tenantId: txDb.tenant.id,
              timestamp: new Date().toISOString(),
              event: "LOGIN_LOCKOUT",
              userId: fresh.id,
              userName: fresh.name,
              userRole: fresh.role,
              details: `Profile locked for ${PROFILE_LOCKOUT_MS / 60_000} minutes after ${MAX_PROFILE_FAILED_ATTEMPTS} failed sign-in attempts.`,
            };
            txDb.sessionAuditLogs = [lockLog, ...txDb.sessionAuditLogs.slice(0, 29)];
          }
          return { outcome: "INVALID" as const, shouldLock };
        }

        if (fresh.failedLoginAttempts || fresh.lockedUntil) {
          txDb.users = txDb.users.map((u) =>
            u.id === fresh.id
              ? { ...u, failedLoginAttempts: 0, lockedUntil: undefined }
              : u
          );
        }
        return { outcome: "OK" as const, user: fresh };
      },
      undefined,
      db.tenant.id,
      { readBack: false }
    );

    if (authCheck.outcome === "LOCKED") {
      return NextResponse.json(
        {
          error: `This profile is locked after too many failed attempts. Try again in ${authCheck.minutesLeft} minute(s) or ask an admin to reset it.`,
        },
        { status: 429 }
      );
    }

    if (authCheck.outcome !== "OK") {
      recordFailedAttempt(rateKey);
      return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
    }

    const targetUser = authCheck.user;

    // Only after the password is right do we say the workspace is switched off.
    if (targetTenant.status === "PAUSED") {
      return NextResponse.json(
        {
          error:
            "This workspace is paused. Please contact your StackLyra account manager.",
          code: "WORKSPACE_PAUSED",
        },
        { status: 403 }
      );
    }

    clearFailedAttempts(rateKey);

    const authMethod: "JWT_PIN" | "OAUTH_SSO" = "JWT_PIN";
    const resolvedTenant = targetTenant;

    const sessionId = await issueTenantSession({
      tenantId: resolvedTenant.id,
      userId: targetUser.id,
      ttlSeconds: 8 * 60 * 60,
      authMethod,
    });
    const { token, fullPayload } = signJwt(
      {
        sub: targetUser.id,
        tid: resolvedTenant.id,
        tslug: resolvedTenant.slug,
        bid: targetUser.branchId,
        name: targetUser.name,
        role: targetUser.role,
        membershipRole: targetUser.membershipRole,
        isPlatformAdmin: false,
        email: targetUser.email,
        sid: sessionId,
        authMethod,
      },
      8 * 60 * 60
    );

    const newSession: ActiveSession = {
      sessionId,
      tenantId: resolvedTenant.id,
      tenantSlug: resolvedTenant.slug,
      branchId: targetUser.branchId,
      userId: targetUser.id,
      userName: targetUser.name,
      userRole: targetUser.role,
      membershipRole: targetUser.membershipRole,
      isPlatformAdmin: false,
      userTitle: targetUser.title,
      email: targetUser.email,
      authMethod,
      issuedAt: new Date(fullPayload.iat * 1000).toISOString(),
      expiresAt: new Date(fullPayload.exp * 1000).toISOString(),
      lastHeartbeatAt: new Date().toISOString(),
      jwtTokenPreview: `${token.slice(0, 28)}...${token.slice(-16)}`,
    };

    const auditEntry: SessionAuditLog = {
      id: `audit-${crypto.randomUUID()}`,
      tenantId: resolvedTenant.id,
      timestamp: new Date().toISOString(),
      event: "LOGIN_SUCCESS",
      userId: targetUser.id,
      userName: targetUser.name,
      userRole: targetUser.role,
      details: `Signed in to workspace "${resolvedTenant.slug}" via ${authMethod}.`,
    };

    // Successful sign-in: reset the lockout counter, upgrade a legacy plaintext PIN to a
    // hash, and record the login — all in one transaction.
    await withTransaction(
      (txDb) => {
        txDb.users = txDb.users.map((u) => {
          if (u.id !== targetUser.id) return u;
          const next = { ...u };
          if (next.failedLoginAttempts || next.lockedUntil) {
            next.failedLoginAttempts = 0;
            next.lockedUntil = undefined;
          }
          migrateLegacyPins([next]);
          return next;
        });
        txDb.sessionAuditLogs = [auditEntry, ...txDb.sessionAuditLogs.slice(0, 29)];
      },
      undefined,
      resolvedTenant.id,
      { readBack: false }
    );

    cookieStore.set(
      STACKLYRA_CONFIG.cookieName,
      token,
      buildSessionCookieOptions(8 * 60 * 60)
    );

    const nextLogs = [auditEntry, ...db.sessionAuditLogs].slice(0, 30);
    return NextResponse.json({
      authenticated: true,
      user: sanitizeUserForClient(targetUser, targetUser),
      tenant: resolvedTenant,
      decodedJwt: fullPayload,
      activeSession: newSession,
      sessionAuditLogs:
        targetUser.role === "ADMIN"
          ? nextLogs
          : nextLogs.filter((l) => l.userId === targetUser.id),
    });
  } catch (err) {
    const dataLayer = mapDataLayerError(err);
    if (dataLayer) {
      return NextResponse.json(dataLayer.body, { status: dataLayer.status });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Authentication failed" },
      { status: 400 }
    );
  }
}
