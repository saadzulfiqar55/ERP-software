import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { DEFAULT_TENANT_SLUG } from "@/core/audit";
import { mapDataLayerError } from "@/core/db";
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
  recordPlatformLoginFailure,
  requestMeta,
  revokeAllPlatformSessions,
  revokePlatformSession,
  updatePlatformAdmin,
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

/** GET /api/platform/auth — current platform session, if any. */
export async function GET() {
  try {
    const session = await readPlatformSession();
    if (!session) {
      return json({ authenticated: false, setupRequired: (await countPlatformAdmins()) === 0 });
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
        // First run: the existing StackLyra owner account (flagship workspace) becomes the first
        // platform admin, and must set up two-factor authentication before getting in.
        const match = await findUserAcrossTenantsAsync({ tenantSlug: DEFAULT_TENANT_SLUG, identifier: username });
        const owner = match && match.user.id === "user-admin-1" && match.user.role === "ADMIN" ? match.user : null;
        const envPassword = process.env.ADMIN_PASSWORD?.trim();
        const hashOk = owner ? verifyPassword(password, owner.passwordHash) : verifyPassword(password, DUMMY_HASH);
        const envOk =
          Boolean(owner && envPassword && !owner.passwordUpdatedInDb) && timingSafeEqualStrings(password, envPassword!);
        if (!owner || (!hashOk && !envOk)) {
          noteIpFailure(ip);
          await platformAudit("LOGIN_FAILED", null, `First-run sign-in failed for "${username}".`);
          return json({ error: GENERIC_LOGIN_ERROR }, 401);
        }
        admin = await createFirstPlatformAdmin({
          username: owner.username || username,
          email: owner.email,
          name: owner.name,
          passwordHash: hashOk && owner.passwordHash ? owner.passwordHash : hashPassword(password),
        });
        if (!admin) {
          // Another request created the first admin a moment ago; continue as a normal login.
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
        const locked = lockedMessage(admin);
        if (locked) return json({ error: locked }, 429);
        if (!verifyPassword(password, admin.passwordHash)) {
          noteIpFailure(ip);
          const { locked: nowLocked } = await recordPlatformLoginFailure(admin.id);
          await platformAudit("LOGIN_FAILED", admin.id, nowLocked ? "Wrong password; account locked." : "Wrong password.");
          return json({ error: GENERIC_LOGIN_ERROR }, 401);
        }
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
      const admin = await findPlatformAdminById(challenge.aid);
      if (!admin) return json({ error: "Your sign-in expired. Enter your password again.", restart: true }, 401);
      const locked = lockedMessage(admin);
      if (locked) return json({ error: locked }, 429);

      const fail = async (reason: string) => {
        noteIpFailure(ip);
        const { locked: nowLocked } = await recordPlatformLoginFailure(admin.id);
        await platformAudit("2FA_FAILED", admin.id, nowLocked ? `${reason}; account locked.` : reason);
        return json({ error: nowLocked ? "Too many failed attempts. The account is locked for 15 minutes." : "That code is not valid. Check your authenticator app and try again." }, 401);
      };

      if (action === "ENROLL") {
        if (admin.totpEnabled || !challenge.sec) {
          return json({ error: "Two-factor authentication is already set up. Sign in again.", restart: true }, 409);
        }
        const secret = decryptSecret(challenge.sec);
        const step = verifyTotp(secret, String(body.code || ""));
        if (step === null) return fail("Wrong code while setting up two-factor authentication");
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

      // VERIFY
      if (!admin.totpEnabled || !admin.totpSecretEnc) {
        return json({ error: "Sign in again to set up two-factor authentication.", restart: true }, 409);
      }
      let remainingRecovery: number | null = null;
      if (typeof body.recoveryCode === "string" && body.recoveryCode.trim()) {
        remainingRecovery = await consumeRecoveryCode(admin.id, hashRecoveryCode(body.recoveryCode));
        if (remainingRecovery === null) return fail("Invalid recovery code");
      } else {
        const step = verifyTotp(decryptSecret(admin.totpSecretEnc), String(body.code || ""), admin.totpLastStep);
        if (step === null || !(await claimTotpStep(admin.id, step))) return fail("Wrong or reused 2FA code");
      }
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
