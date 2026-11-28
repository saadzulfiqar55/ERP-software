import { NextResponse } from "next/server";
import { mapDataLayerError } from "@/core/db";
import { cookies } from "next/headers";
import { DEFAULT_BRANCH_ID, DEFAULT_TENANT_ID } from "@/core/audit";
import {
  buildRoleLegacyPermissions,
  readVerifiedJwtCookie,
  ROLE_PERMISSION_MATRIX,
  sanitizeUserForClient,
} from "@/core/auth";
import { SAAS_PLANS } from "@/core/saas/entitlements";
import { sanitizeNoSqlPayload } from "@/core/validation";
import { signJwt } from "@/lib/auth-jwt";
import { issueTenantSession } from "@/core/auth/sessions";
import { createWorkspace, WorkspaceInputError } from "@/core/saas/provision";
import {
  buildSessionCookieOptions,
  getCorsHeaders,
  STACKLYRA_CONFIG,
} from "@/lib/config";
import {
  findTenantStrict,
  provisionNewTenantWorkspaceAsync,
  readTenantAuthView,
} from "@/lib/db";
import {
  ActiveSession,
  SubscriptionPlanId,
  UserProfile,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const selfSignupEnabled = () => process.env.ALLOW_SELF_SIGNUP?.trim().toLowerCase() === "true";

function computeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SL";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: getCorsHeaders(request.headers.get("origin")),
  });
}

/**
 * GET /api/saas/onboarding
 * - Publicly checks workspace slug availability (`?checkSlug=crescent`)
 * - Or returns full SaaS tenants list when called by Platform Super Admin (`saad`)
 */
export async function GET(request: Request) {
  try {
    return await handleGet(request);
  } catch (err) {
    const dataLayer = mapDataLayerError(err);
    if (dataLayer) {
      return NextResponse.json(dataLayer.body, { headers: getCorsHeaders(request.headers.get("origin")), status: dataLayer.status });
    }
    console.error("[api] GET failed:", err);
    return NextResponse.json({ error: "Request failed." }, { headers: getCorsHeaders(request.headers.get("origin")), status: 500 });
  }
}

async function handleGet(request: Request) {
  const cors = getCorsHeaders(request.headers.get("origin"));
  const url = new URL(request.url);
  const checkSlug = url.searchParams.get("checkSlug")?.trim().toLowerCase();

  if (checkSlug !== undefined && checkSlug !== null && !selfSignupEnabled()) {
    // Not public: it would let anyone list which businesses use StackLyra.
    return NextResponse.json({ error: "Not available." }, { status: 404, headers: cors });
  }
  if (checkSlug) {
    const cleanSlug = checkSlug.replace(/[^a-z0-9-]/g, "");
    const existing = await findTenantStrict(cleanSlug);
    return NextResponse.json(
      {
        slug: cleanSlug,
        available: !existing && cleanSlug.length >= 2,
      },
      { headers: cors }
    );
  }

  const verified = await readVerifiedJwtCookie();
  if (!verified) {
    return NextResponse.json(
      { plans: Object.values(SAAS_PLANS) },
      { headers: cors }
    );
  }

  // Tenant sessions only ever see their own organization. The list of all organizations lives
  // in the separate platform console (/platform-admin, /api/platform/*).
  const callerDb = await readTenantAuthView(verified.decoded.tid || DEFAULT_TENANT_ID);
  return NextResponse.json(
    {
      tenant: callerDb.tenant,
      plans: Object.values(SAAS_PLANS),
    },
    { headers: cors }
  );
}

/**
 * POST /api/saas/onboarding
 * 1. `action: "REGISTER_WORKSPACE"` — Self-serve SaaS workspace onboarding (creates organization + owner user + clean defaults + signs in).
 * 2. `action: "UPDATE_SUBSCRIPTION"` — Tenant owner or Platform Admin updates plan tier / status.
 */
export async function POST(request: Request) {
  const cors = getCorsHeaders(request.headers.get("origin"));
  try {
    const rawBody = await request.json();
    const body = sanitizeNoSqlPayload(rawBody);
    const action = String(body.action || "REGISTER_WORKSPACE");

    if (action === "UPDATE_SUBSCRIPTION") {
      // Plan / status changes grant paid entitlements. Tenants upgrade through checkout (the
      // signed billing webhook); manual changes are made only from the platform console.
      return NextResponse.json(
        {
          error:
            "Plan changes are applied after payment is confirmed. Contact StackLyra billing to upgrade.",
        },
        { status: 403, headers: cors }
      );
    }

    // REGISTER_WORKSPACE: public self-serve signup. Off by default: workspaces are created by
    // StackLyra from the platform console (/platform-admin). Set ALLOW_SELF_SIGNUP=true to offer
    // public trials.
    if (!selfSignupEnabled()) {
      return NextResponse.json(
        {
          error:
            "New workspaces are set up by StackLyra. Contact us to get started.",
          code: "SIGNUP_DISABLED",
        },
        { status: 403, headers: cors }
      );
    }
    let created: Awaited<ReturnType<typeof createWorkspace>>;
    try {
      created = await createWorkspace(body, { allowActiveStatus: false });
    } catch (inputErr) {
      if (inputErr instanceof WorkspaceInputError) {
        return NextResponse.json({ error: inputErr.message }, { status: 400, headers: cors });
      }
      throw inputErr;
    }
    const { tenant, db, owner: ownerUser } = created;

    const sessionId = await issueTenantSession({
      tenantId: tenant.id,
      userId: ownerUser.id,
      ttlSeconds: 8 * 60 * 60,
      authMethod: "JWT_PIN",
    });
    const { token, fullPayload } = signJwt(
      {
        sub: ownerUser.id,
        tid: tenant.id,
        tslug: tenant.slug,
        bid: ownerUser.branchId,
        name: ownerUser.name,
        role: ownerUser.role,
        membershipRole: "OWNER",
        isPlatformAdmin: false,
        email: ownerUser.email,
        sid: sessionId,
        authMethod: "JWT_PIN",
      },
      8 * 60 * 60
    );

    const activeSession: ActiveSession = {
      sessionId,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      branchId: ownerUser.branchId,
      userId: ownerUser.id,
      userName: ownerUser.name,
      userRole: ownerUser.role,
      membershipRole: "OWNER",
      isPlatformAdmin: false,
      userTitle: ownerUser.title,
      email: ownerUser.email,
      authMethod: "JWT_PIN",
      issuedAt: new Date(fullPayload.iat * 1000).toISOString(),
      expiresAt: new Date(fullPayload.exp * 1000).toISOString(),
      lastHeartbeatAt: new Date().toISOString(),
      jwtTokenPreview: `${token.slice(0, 28)}...${token.slice(-16)}`,
    };

    // The workspace and owner were committed in one transaction by provisioning;
    // the session itself is a stateless JWT and needs no extra write.

    const cookieStore = await cookies();
    cookieStore.set(
      STACKLYRA_CONFIG.cookieName,
      token,
      buildSessionCookieOptions(8 * 60 * 60)
    );

    return NextResponse.json(
      {
        authenticated: true,
        tenant,
        user: sanitizeUserForClient(ownerUser, ownerUser),
        activeSession,
        sessionAuditLogs: db.sessionAuditLogs,
      },
      { status: 201, headers: cors }
    );
  } catch (err) {
    const dataLayer = mapDataLayerError(err);
    if (dataLayer) {
      return NextResponse.json(dataLayer.body, { status: dataLayer.status, headers: cors });
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to provision SaaS workspace",
      },
      { status: 400, headers: cors }
    );
  }
}
