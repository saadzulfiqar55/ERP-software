import crypto from "crypto";
import { NextResponse } from "next/server";
import { DEFAULT_TENANT_ID } from "@/core/audit";
import { revokeAllTenantSessions, revokeUserSessions } from "@/core/auth/sessions";
import { mapDataLayerError, withTransaction } from "@/core/db";
import {
  assertSameOrigin,
  eraseWorkspaceData,
  listPlatformAudit,
  listPlatformSessions,
  platformAudit,
  PlatformHttpError,
  requirePlatformSession,
} from "@/core/platform";
import { buildTenantSubscription, SAAS_PLANS } from "@/core/saas/entitlements";
import { createWorkspace, MIN_PASSWORD_LENGTH, normalizeSlug, WorkspaceInputError } from "@/core/saas/provision";
import { findTenantStrict, getReadyDatabase, listTenantsRegistry } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { runQuery } from "@/lib/postgres";
import { SubscriptionPlanId, TenantOrganization, TenantStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/** Statuses the plan editor may set; PAUSED / DELETED have their own actions. */
const BILLING_STATUSES: TenantStatus[] = ["TRIALING", "ACTIVE", "PAST_DUE", "SUSPENDED"];

class InputError extends Error {}

function tenantView(t: TenantOrganization, owners: Map<string, { username: string; name: string; staff: number }>) {
  const o = owners.get(t.id);
  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    segment: t.segment,
    ownerEmail: t.ownerEmail,
    ownerUsername: o?.username || "",
    ownerName: o?.name || "",
    staffCount: o?.staff ?? 0,
    planId: t.planId,
    status: t.status,
    createdAt: t.createdAt,
    billingCycle: t.subscription?.billingCycle,
    currentPeriodEnd: t.subscription?.currentPeriodEnd,
    protected: t.id === DEFAULT_TENANT_ID,
  };
}

async function ownerDirectory() {
  const sql = await getReadyDatabase();
  const rows = await runQuery(
    sql,
    `SELECT t.id,
            coalesce(o.username, '') AS username,
            coalesce(o.payload->>'name', '') AS name,
            (SELECT count(*)::int FROM stacklyra_users s WHERE s.tenant_id = t.id) AS staff
     FROM stacklyra_tenants t
     LEFT JOIN stacklyra_users o ON o.tenant_id = t.id AND o.id = t.owner_user_id`
  );
  return new Map(rows.map((r) => [String(r.id), { username: String(r.username), name: String(r.name), staff: Number(r.staff) }]));
}

async function buildView(adminId: string) {
  const [tenants, owners, audit, sessions] = await Promise.all([
    listTenantsRegistry(),
    ownerDirectory(),
    listPlatformAudit(50),
    listPlatformSessions(adminId),
  ]);
  return {
    tenants: tenants.map((t) => tenantView(t, owners)),
    plans: Object.values(SAAS_PLANS).map((p) => ({ id: p.planId, name: p.name, monthlyPricePkr: p.monthlyPricePkr })),
    audit,
    sessions,
  };
}

/** GET /api/platform/tenants — all workspaces, recent platform activity, my active sessions. */
export async function GET(request: Request) {
  try {
    await requirePlatformSession();
    const checkSlug = new URL(request.url).searchParams.get("checkSlug");
    if (checkSlug !== null) {
      const slug = normalizeSlug(checkSlug);
      const taken = slug.length >= 2 ? Boolean(await findTenantStrict(slug)) || Boolean(await findTenantStrict(`ten-${slug}`)) : false;
      return json({ slug, available: slug.length >= 2 && !taken });
    }
    const session = await requirePlatformSession();
    return json(await buildView(session.admin.id));
  } catch (err) {
    return errorResponse(err);
  }
}

async function setStatus(target: TenantOrganization, status: TenantStatus) {
  await withTransaction(
    (txDb) => {
      txDb.tenant = { ...txDb.tenant, status, updatedAt: new Date().toISOString() };
    },
    undefined,
    target.id,
    { readBack: false }
  );
}

function generateTemporaryPassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(12);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}

/**
 * POST /api/platform/tenants
 *   { action: "CREATE_TENANT", organizationName, slug, segment, planId, status, billingCycle,
 *     ownerName, ownerEmail, ownerUsername, password }
 *   { action: "UPDATE_SUBSCRIPTION", tenantId, planId?, status?, billingCycle? }
 *   { action: "PAUSE" | "RESUME" | "DELETE" | "RESTORE", tenantId }
 *   { action: "ERASE", tenantId, confirmSlug }
 *   { action: "RESET_OWNER_PASSWORD", tenantId, password? }   (generated when omitted)
 */
export async function POST(request: Request) {
  try {
    await assertSameOrigin(request);
    const session = await requirePlatformSession();
    const adminId = session.admin.id;
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "CREATE_TENANT") {
      const { tenant, owner } = await createWorkspace(
        {
          organizationName: body.organizationName,
          slug: body.slug,
          segment: body.segment,
          planId: body.planId,
          ownerName: body.ownerName,
          ownerEmail: body.ownerEmail,
          ownerUsername: body.ownerUsername,
          password: body.password,
          status: body.status,
          billingCycle: body.billingCycle,
        },
        { allowActiveStatus: true }
      );
      await platformAudit(
        "TENANT_CREATED",
        adminId,
        `Created workspace ${tenant.name} (${tenant.slug}) on ${tenant.planId}/${tenant.status}; owner ${owner.username} <${owner.email}>.`
      );
      return json({
        ok: true,
        created: { slug: tenant.slug, name: tenant.name, ownerUsername: owner.username },
        ...(await buildView(adminId)),
      });
    }

    const target = await findTenantStrict(String(body.tenantId || ""));
    if (!target) return json({ error: "Workspace not found." }, 404);
    const label = `${target.name} (${target.slug})`;

    switch (action) {
      case "UPDATE_SUBSCRIPTION": {
        if (target.status === "DELETED") throw new InputError("Restore the workspace before changing its plan.");
        const planId = (body.planId ? String(body.planId) : target.planId) as SubscriptionPlanId;
        if (!SAAS_PLANS[planId]) throw new InputError(`Unknown plan "${planId}".`);
        const keepPaused = target.status === "PAUSED";
        const requested = (body.status ? String(body.status) : target.status) as TenantStatus;
        if (!keepPaused && !BILLING_STATUSES.includes(requested)) throw new InputError(`Unknown status "${requested}".`);
        const status: TenantStatus = keepPaused ? "PAUSED" : requested;
        const subStatus = keepPaused ? "ACTIVE" : status;
        const billingCycle =
          body.billingCycle === "ANNUAL" || body.billingCycle === "MONTHLY"
            ? (body.billingCycle as "ANNUAL" | "MONTHLY")
            : target.subscription?.billingCycle === "ANNUAL"
            ? "ANNUAL"
            : "MONTHLY";
        await withTransaction(
          (txDb) => {
            txDb.tenant = {
              ...txDb.tenant,
              planId,
              status,
              subscription: buildTenantSubscription(planId, subStatus as never, billingCycle, txDb.tenant.subscription?.provider || "MANUAL_IBFT"),
              updatedAt: new Date().toISOString(),
            };
          },
          undefined,
          target.id,
          { readBack: false }
        );
        await platformAudit("TENANT_SUBSCRIPTION_CHANGED", adminId, `${label}: ${target.planId}/${target.status} to ${planId}/${status} (${billingCycle}).`);
        break;
      }
      case "PAUSE": {
        if (target.status === "DELETED") throw new InputError("This workspace is deleted.");
        if (target.status === "PAUSED") throw new InputError("This workspace is already paused.");
        await setStatus(target, "PAUSED");
        const n = await revokeAllTenantSessions(target.id, "WORKSPACE_PAUSED");
        await platformAudit("TENANT_PAUSED", adminId, `${label} paused; ${n} session(s) signed out.`);
        break;
      }
      case "RESUME": {
        if (target.status !== "PAUSED") throw new InputError("Only a paused workspace can be resumed.");
        const resumed: TenantStatus =
          target.subscription?.status && BILLING_STATUSES.includes(target.subscription.status as TenantStatus)
            ? (target.subscription.status as TenantStatus)
            : "ACTIVE";
        await setStatus(target, resumed);
        await platformAudit("TENANT_RESUMED", adminId, `${label} resumed (${resumed}).`);
        break;
      }
      case "DELETE": {
        if (target.id === DEFAULT_TENANT_ID) throw new InputError("The StackLyra system workspace can't be deleted. Pause it instead.");
        if (target.status === "DELETED") throw new InputError("This workspace is already deleted.");
        await setStatus(target, "DELETED");
        const n = await revokeAllTenantSessions(target.id, "WORKSPACE_DELETED");
        await platformAudit("TENANT_DELETED", adminId, `${label} deleted (restorable); ${n} session(s) signed out.`);
        break;
      }
      case "RESTORE": {
        if (target.status !== "DELETED") throw new InputError("Only a deleted workspace can be restored.");
        // Restored workspaces come back paused, so nobody can sign in until you resume them.
        await setStatus(target, "PAUSED");
        await platformAudit("TENANT_RESTORED", adminId, `${label} restored (paused).`);
        break;
      }
      case "ERASE": {
        if (target.id === DEFAULT_TENANT_ID) throw new InputError("The StackLyra system workspace can't be erased.");
        if (target.status !== "DELETED") throw new InputError("Delete the workspace first. Only deleted workspaces can be erased.");
        if (String(body.confirmSlug || "").trim().toLowerCase() !== target.slug) {
          throw new InputError(`Type the workspace ID "${target.slug}" to confirm.`);
        }
        const counts = await eraseWorkspaceData(target.id);
        const total = Object.values(counts).reduce((a, b) => a + b, 0);
        await platformAudit("TENANT_ERASED", adminId, `${label} permanently erased (${total} records).`);
        break;
      }
      case "RESET_OWNER_PASSWORD": {
        if (target.status === "DELETED") throw new InputError("Restore the workspace first.");
        const provided = typeof body.password === "string" ? body.password : "";
        if (provided && provided.length < MIN_PASSWORD_LENGTH) {
          throw new InputError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
        }
        const password = provided || generateTemporaryPassword();
        let ownerId = "";
        let ownerUsername = "";
        await withTransaction(
          (txDb) => {
            const owner = txDb.users.find((u) => u.id === txDb.tenant.ownerUserId) ||
              txDb.users.find((u) => u.membershipRole === "OWNER");
            if (!owner) throw new InputError("This workspace has no owner account.");
            ownerId = owner.id;
            ownerUsername = owner.username || owner.email;
            txDb.users = txDb.users.map((u) =>
              u.id === owner.id
                ? { ...u, passwordHash: hashPassword(password), passwordUpdatedInDb: true, authType: "PASSWORD", failedLoginAttempts: 0, lockedUntil: undefined }
                : u
            );
          },
          undefined,
          target.id,
          { readBack: false }
        );
        const n = await revokeUserSessions(target.id, ownerId, "PASSWORD_RESET_BY_PLATFORM");
        await platformAudit("TENANT_OWNER_PASSWORD_RESET", adminId, `${label}: owner ${ownerUsername} password reset; ${n} session(s) signed out.`);
        return json({
          ok: true,
          ownerUsername,
          ...(provided ? {} : { temporaryPassword: password }),
          ...(await buildView(adminId)),
        });
      }
      default:
        throw new InputError("Unknown action.");
    }
    return json({ ok: true, ...(await buildView(adminId)) });
  } catch (err) {
    return errorResponse(err);
  }
}

function errorResponse(err: unknown) {
  if (err instanceof PlatformHttpError) return json({ error: err.message }, err.status);
  if (err instanceof InputError || err instanceof WorkspaceInputError) return json({ error: err.message }, 400);
  const dataLayer = mapDataLayerError(err);
  if (dataLayer) return json(dataLayer.body, dataLayer.status);
  console.error("[platform] tenants failed:", err);
  return json({ error: "Request failed." }, 500);
}
