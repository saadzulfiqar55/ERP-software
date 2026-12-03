import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { DEFAULT_TENANT_SLUG } from "@/core/audit";
import { mapDataLayerError, withTransaction } from "@/core/db";
import {
  assertSameOrigin,
  claimTotpStep,
  consumeRecoveryCode,
  countPlatformAdmins,
  createFirstPlatformAdmin,
  createPlatformSession,
  findPlatformAdminById,
  findPlatformAdminByLogin,
  issueChallenge,
  PLATFORM_CHALLENGE_TTL_MS,
  PLATFORM_SESSION_ABSOLUTE_MS,
  platformAudit,
  platformChallengeCookie,
  platformCookieOptions,
  PlatformHttpError,
  platformSessionCookie,
  readChallenge,
  readPlatformSession,
  requestMeta,
  revokeAllPlatformSessions,
  revokePlatformSession,
  updatePlatformAdmin,
  withPlatformAdminAuthLock,
  type PlatformAdmin,
} from "@/core/platform";
import { findUserAcrossTenantsAsync } from "@/lib/db";
import { hashPassword, timingSafeEqualStrings, verifyPassword } from "@/lib/password";
import {
  SecretKeyMismatchError,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
} from "@/lib/platform-crypto";
import { generateTotpSecret, totpUri, verifyTotp } from "@/lib/totp";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const GENERIC_LOGIN_ERROR = "Incorrect username or password.";
// Used to spend the same time on unknown usernames as on wrong passwords.
const DUMMY_HASH = hashPassword("stacklyra-platform-timing-equalizer");

// Best-effort per-IP throttle (per server instance). The durable limit is the per-account
// lockout stored in the database.
const ipFailures = new Map<string, { count: number; resetAt: number }>();
function ipThrottled(ip: string): boolean {
  const e = ipFailures.get(ip);
  if (!e || Date.now() > e.resetAt) return false;
  return e.count >= 20;
}
function noteIpFailure(ip: string) {
  const e = ipFailures.get(ip);
  if (!e || Date.now() > e.resetAt) ipFailures.set(ip, { count: 1, resetAt: Date.now() + 15 * 60 * 1000 });
  else e.count += 1;
}

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

function lockedMessage(admin: PlatformAdmin): string | null {
  if (admin.lockedUntil && admin.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.max(1, Math.ceil((admin.lockedUntil.getTime() - Date.now()) / 60_000));
    return `Too many failed attempts. This account is locked for ${minutes} more minute(s).`;
  }
  return null;
}

function adminView(admin: PlatformAdmin) {
  return { username: admin.username, email: admin.email, name: admin.name };
}

async function startSession(admin: PlatformAdmin) {
  const { token, expiresAt } = await createPlatformSession(admin.id);
  const store = await cookies();
  store.set(platformSessionCookie(), token, platformCookieOptions(Math.floor(PLATFORM_SESSION_ABSOLUTE_MS / 1000)));
  store.delete(platformChallengeCookie());
  await updatePlatformAdmin(admin.id, { failedAttempts: 0, lockedUntil: null, lastLoginAt: "now" });
  return expiresAt;
}

/** GET /api/platform/auth — current platform session, if any. Never leaks unauthenticated bootstrap state (P0-7). */
export async function GET() {
  try {
    const session = await readPlatformSession();
    if (!session) {
      return json({ authenticated: false });
    }
    return json({ authenticated: true, admin: adminView(session.admin), expiresAt: session.expiresAt });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * POST /api/platform/auth
 *   { action: "LOGIN", username, password }  → { next: "TOTP" } | { next: "ENROLL", secret, otpauthUri }
 *   { action: "VERIFY", code } | { action: "VERIFY", recoveryCode }  → signed in
 *   { action: "ENROLL", code }  → signed in, returns one-time recovery codes
 *   { action: "LOGOUT" } | { action: "LOGOUT_ALL" }
 */
export async function POST(request: Request) {
  try {
    await assertSameOrigin(request);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || "");
    const store = await cookies();
    const { ip } = await requestMeta();

    if (action === "LOGOUT" || action === "LOGOUT_ALL") {
      const session = await readPlatformSession();
      if (session) {
        if (action === "LOGOUT_ALL") {
          const n = await revokeAllPlatformSessions(session.admin.id);
          await platformAudit("LOGOUT_ALL", session.admin.id, `Signed out ${n} session(s).`);
        } else {
          await revokePlatformSession(session.tokenHash);
          await platformAudit("LOGOUT", session.admin.id);
        }
      }
      store.delete(platformSessionCookie());
      store.delete(platformChallengeCookie());
      return json({ authenticated: false });
    }

    if (ipThrottled(ip)) {
      return json({ error: "Too many attempts from this network. Try again in 15 minutes." }, 429);
    }

    // ---- Step 1: username + password ------------------------------------------------------
    if (action === "LOGIN") {
      const username = String(body.username || "").trim().toLowerCase().slice(0, 120);
      const password = String(body.password || "").slice(0, 200);
      if (!username || !password) return json({ error: "Enter your username and password." }, 400);

      let admin = await findPlatformAdminByLogin(username);

      if (!admin && (await countPlatformAdmins()) === 0) {
        // P0-7: Gate first-run bootstrap behind ALLOW_PLATFORM_BOOTSTRAP in production and
        // enforce the flagship owner's DB-persisted lockout atomically under the tenant lock.
        if (
          process.env.NODE_ENV === "production" &&
          process.env.ALLOW_PLATFORM_BOOTSTRAP !== "true"
        ) {
          verifyPassword(password, DUMMY_HASH);
          noteIpFailure(ip);
          return json({ error: GENERIC_LOGIN_ERROR }, 401);
        }

        const match = await findUserAcrossTenantsAsync({ tenantSlug: DEFAULT_TENANT_SLUG, identifier: username });
        const matchedOwner = match && match.user.id === "user-admin-1" && match.user.role === "ADMIN" ? match.user : null;
        if (!matchedOwner || !match) {
          verifyPassword(password, DUMMY_HASH);
          noteIpFailure(ip);
          await platformAudit("LOGIN_FAILED", null, `First-run sign-in failed for "${username}".`);
          return json({ error: GENERIC_LOGIN_ERROR }, 401);
        }

        const envPassword = process.env.ADMIN_PASSWORD?.trim();
        const { result: bootCheck } = await withTransaction(
          (txDb) => {
            const fresh = txDb.users.find((u) => u.id === matchedOwner.id && u.role === "ADMIN");
            if (!fresh) return { ok: false as const, locked: false };
            const lockedUntilMs = fresh.lockedUntil ? Date.parse(fresh.lockedUntil) : 0;
            if (lockedUntilMs && lockedUntilMs > Date.now()) {
              return { ok: false as const, locked: true };
            }
            const hashOk = verifyPassword(password, fresh.passwordHash);
            const envOk =
              Boolean(envPassword && !fresh.passwordUpdatedInDb) &&
              timingSafeEqualStrings(password, envPassword!);
            if (!hashOk && !envOk) {
              const attempts = (fresh.failedLoginAttempts || 0) + 1;
              const shouldLock = attempts >= 5;
              txDb.users = txDb.users.map((u) =>
                u.id === fresh.id
                  ? {
                      ...u,
                      failedLoginAttempts: shouldLock ? 0 : attempts,
                      lockedUntil: shouldLock
                        ? new Date(Date.now() + 15 * 60 * 1000).toISOString()
                        : u.lockedUntil,
                    }
                  : u
              );
              return { ok: false as const, locked: shouldLock };
            }
            return {
              ok: true as const,
              owner: fresh,
              hashOk,
            };
          },
          undefined,
          match.tenant.id,
          { readBack: false }
        );

        if (!bootCheck.ok) {
          noteIpFailure(ip);
          await platformAudit("LOGIN_FAILED", null, `First-run sign-in failed for "${username}".`);
          return json(
            { error: bootCheck.locked ? "Too many failed attempts. Try again in 15 minutes." : GENERIC_LOGIN_ERROR },
            bootCheck.locked ? 429 : 401
          );
        }

        const { owner, hashOk } = bootCheck;
        admin = await createFirstPlatformAdmin({
          username: owner.username || username,
          email: owner.email,
          name: owner.name,
          passwordHash: hashOk && owner.passwordHash ? owner.passwordHash : hashPassword(password),
        });
        if (!admin) {
          admin = await findPlatformAdminByLogin(username);
          if (!admin) return json({ error: GENERIC_LOGIN_ERROR }, 401);
        } else {
          await platformAudit("BOOTSTRAP", admin.id, `First platform admin created from workspace owner "${owner.username}".`);
        }
      } else if (!admin) {
        verifyPassword(password, DUMMY_HASH);
        noteIpFailure(ip);
        await platformAudit("LOGIN_FAILED", null, `Unknown platform username "${username}".`);
        return json({ error: GENERIC_LOGIN_ERROR }, 401);
      } else {
        // P1-11: Verify password and increment lockout atomically under FOR UPDATE row lock.
        const pwCheck = await withPlatformAdminAuthLock(admin.id, async (lockedAdmin, ops) => {
          const locked = lockedMessage(lockedAdmin);
          if (locked) return { status: "LOCKED" as const, message: locked };
          if (!verifyPassword(password, lockedAdmin.passwordHash)) {
            const { locked: nowLocked } = await ops.recordFailure();
            return { status: "INVALID" as const, nowLocked };
          }
          return { status: "OK" as const, admin: lockedAdmin };
        });
        if (!pwCheck || pwCheck.status === "LOCKED") {
          return json({ error: pwCheck?.status === "LOCKED" ? pwCheck.message : GENERIC_LOGIN_ERROR }, pwCheck?.status === "LOCKED" ? 429 : 401);
        }
        if (pwCheck.status === "INVALID") {
          noteIpFailure(ip);
          await platformAudit("LOGIN_FAILED", admin.id, pwCheck.nowLocked ? "Wrong password; account locked." : "Wrong password.");
          return json({ error: GENERIC_LOGIN_ERROR }, 401);
        }
        admin = pwCheck.admin;
      }

      const challengeAge = Math.floor(PLATFORM_CHALLENGE_TTL_MS / 1000);
      if (admin.totpEnabled) {
        store.set(platformChallengeCookie(), issueChallenge(admin.id, "TOTP"), platformCookieOptions(challengeAge));
        return json({ next: "TOTP" });
      }
      const secret = generateTotpSecret();
      store.set(
        platformChallengeCookie(),
        issueChallenge(admin.id, "ENROLL", encryptSecret(secret)),
        platformCookieOptions(challengeAge)
      );
      return json({ next: "ENROLL", secret, otpauthUri: totpUri(secret, admin.username) });
    }

    // ---- Step 2: the 6-digit code (or a recovery code) ------------------------------------
    if (action === "VERIFY" || action === "ENROLL") {
      const challenge = await readChallenge();
      if (!challenge || challenge.stage !== (action === "VERIFY" ? "TOTP" : "ENROLL")) {
        return json({ error: "Your sign-in expired. Enter your password again.", restart: true }, 401);
      }

      // P1-11: Check lock + verify TOTP/recovery code + increment failure atomically under FOR UPDATE.
      const stepCheck = await withPlatformAdminAuthLock(
        challenge.aid,
        async (lockedAdmin, ops) => {
          const locked = lockedMessage(lockedAdmin);
          if (locked) return { status: "LOCKED" as const, message: locked };

          if (action === "ENROLL") {
            if (lockedAdmin.totpEnabled || !challenge.sec) {
              return {
                status: "CONFLICT" as const,
                error: "Two-factor authentication is already set up. Sign in again.",
              };
            }
            const secret = decryptSecret(challenge.sec);
            const step = verifyTotp(secret, String(body.code || ""));
            if (step === null) {
              const { locked: nowLocked } = await ops.recordFailure();
              return {
                status: "FAILED" as const,
                reason: "Wrong code while setting up two-factor authentication",
                nowLocked,
                adminId: lockedAdmin.id,
              };
            }
            return { status: "ENROLL_OK" as const, admin: lockedAdmin, step };
          }

          if (!lockedAdmin.totpEnabled || !lockedAdmin.totpSecretEnc) {
            return {
              status: "CONFLICT" as const,
              error: "Sign in again to set up two-factor authentication.",
            };
          }
          if (typeof body.recoveryCode === "string" && body.recoveryCode.trim()) {
            const remainingRecovery = await ops.consumeRecoveryCode(
              hashRecoveryCode(body.recoveryCode)
            );
            if (remainingRecovery === null) {
              const { locked: nowLocked } = await ops.recordFailure();
              return {
                status: "FAILED" as const,
                reason: "Invalid recovery code",
                nowLocked,
                adminId: lockedAdmin.id,
              };
            }
            return { status: "VERIFY_OK" as const, admin: lockedAdmin, remainingRecovery };
          }
          const step = verifyTotp(
            decryptSecret(lockedAdmin.totpSecretEnc),
            String(body.code || ""),
            lockedAdmin.totpLastStep
          );
          if (step === null || !(await ops.claimTotpStep(step))) {
            const { locked: nowLocked } = await ops.recordFailure();
            return {
              status: "FAILED" as const,
              reason: "Wrong or reused 2FA code",
              nowLocked,
              adminId: lockedAdmin.id,
            };
          }
          return { status: "VERIFY_OK" as const, admin: lockedAdmin, remainingRecovery: null as number | null };
        }
      );

      if (!stepCheck) {
        return json({ error: "Your sign-in expired. Enter your password again.", restart: true }, 401);
      }
      if (stepCheck.status === "LOCKED") {
        return json({ error: stepCheck.message }, 429);
      }
      if (stepCheck.status === "CONFLICT") {
        return json({ error: stepCheck.error, restart: true }, 409);
      }
      if (stepCheck.status === "FAILED") {
        noteIpFailure(ip);
        await platformAudit(
          "2FA_FAILED",
          stepCheck.adminId,
          stepCheck.nowLocked ? `${stepCheck.reason}; account locked.` : stepCheck.reason
        );
        return json(
          {
            error: stepCheck.nowLocked
              ? "Too many failed attempts. The account is locked for 15 minutes."
              : "That code is not valid. Check your authenticator app and try again.",
          },
          401
        );
      }

      if (stepCheck.status === "ENROLL_OK") {
        const { admin, step } = stepCheck;
        const recoveryCodes = generateRecoveryCodes();
        await updatePlatformAdmin(admin.id, {
          totpSecretEnc: challenge.sec,
          totpEnabled: true,
          totpLastStep: step,
          recoveryCodes: recoveryCodes.map(hashRecoveryCode),
        });
        const expiresAt = await startSession({ ...admin, totpEnabled: true });
        await platformAudit("2FA_ENROLLED", admin.id, "Two-factor authentication turned on.");
        await platformAudit("LOGIN", admin.id, "Signed in (first time with 2FA).");
        return json({ authenticated: true, admin: adminView(admin), expiresAt: expiresAt.toISOString(), recoveryCodes });
      }

      const { admin, remainingRecovery } = stepCheck;
      const expiresAt = await startSession(admin);
      await platformAudit(
        "LOGIN",
        admin.id,
        remainingRecovery !== null ? `Signed in with a recovery code (${remainingRecovery} left).` : "Signed in."
      );
      return json({
        authenticated: true,
        admin: adminView(admin),
        expiresAt: expiresAt.toISOString(),
        ...(remainingRecovery !== null ? { recoveryCodesLeft: remainingRecovery } : {}),
      });
    }

    // ---- Signed-in maintenance ------------------------------------------------------------
    if (action === "REGENERATE_RECOVERY_CODES") {
      const session = await readPlatformSession();
      if (!session) return json({ error: "Platform sign-in required." }, 401);
      const step = verifyTotp(decryptSecret(session.admin.totpSecretEnc!), String(body.code || ""), session.admin.totpLastStep);
      if (step === null || !(await claimTotpStep(session.admin.id, step))) {
        return json({ error: "Enter a current code from your authenticator app." }, 401);
      }
      const recoveryCodes = generateRecoveryCodes();
      await updatePlatformAdmin(session.admin.id, { recoveryCodes: recoveryCodes.map(hashRecoveryCode) });
      await platformAudit("RECOVERY_CODES_REGENERATED", session.admin.id);
      return json({ recoveryCodes });
    }

    if (action === "CHANGE_PASSWORD") {
      const session = await readPlatformSession();
      if (!session) return json({ error: "Platform sign-in required." }, 401);
      const current = String(body.currentPassword || "");
      const next = String(body.newPassword || "");
      if (!verifyPassword(current, session.admin.passwordHash)) {
        return json({ error: "Your current password is not correct." }, 401);
      }
      if (next.length < 12) return json({ error: "Use at least 12 characters for the new password." }, 400);
      const step = verifyTotp(decryptSecret(session.admin.totpSecretEnc!), String(body.code || ""), session.admin.totpLastStep);
      if (step === null || !(await claimTotpStep(session.admin.id, step))) {
        return json({ error: "Enter a current code from your authenticator app." }, 401);
      }
      await updatePlatformAdmin(session.admin.id, { passwordHash: hashPassword(next) });
      // Every other session is signed out; this one stays.
      await revokeAllPlatformSessions(session.admin.id);
      const expiresAt = await startSession(session.admin);
      await platformAudit("PASSWORD_CHANGED", session.admin.id, "Password changed; other sessions signed out.");
      return json({ ok: true, expiresAt: expiresAt.toISOString() });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (err) {
    return errorResponse(err);
  }
}

function errorResponse(err: unknown) {
  if (err instanceof PlatformHttpError) return json({ error: err.message }, err.status);
  if (err instanceof SecretKeyMismatchError) {
    console.error("[platform] 2FA secret unreadable: PLATFORM_SECRET or JWT_SECRET changed since 2FA was set up.");
    return json(
      {
        error:
          "Two-factor authentication can't be checked because the server's secret key changed after 2FA was set up. Restore the previous PLATFORM_SECRET, or reset 2FA for this account in the database and sign in again to set it up.",
        restart: true,
      },
      409
    );
  }
  const dataLayer = mapDataLayerError(err);
  if (dataLayer) return json(dataLayer.body, dataLayer.status);
  console.error("[platform] auth failed:", err);
  return json({ error: "Request failed." }, 500);
}
