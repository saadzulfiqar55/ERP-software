import { DEFAULT_BRANCH_ID } from "@/core/audit";
import { buildRoleLegacyPermissions, ROLE_PERMISSION_MATRIX } from "@/core/auth/permissions";
import { DatabaseSchema, provisionNewTenantWorkspaceAsync } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { SubscriptionPlanId, TenantOrganization, UserProfile } from "@/lib/types";

/** Thrown for input the person filling the form can fix. */
export class WorkspaceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceInputError";
  }
}

export const MIN_PASSWORD_LENGTH = 8;

/** Lowercase letters, digits and hyphens; used in the sign-in form and as the tenant id. */
export function normalizeSlug(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

export function normalizeUsername(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 40);
}

export function computeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SL";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const RESERVED_SLUGS = new Set(["platform-admin", "admin", "api", "www", "app", "erp", "login", "signin", "support"]);

export interface NewWorkspaceInput {
  organizationName: unknown;
  slug?: unknown;
  segment?: unknown;
  planId?: unknown;
  ownerName: unknown;
  ownerEmail: unknown;
  ownerUsername?: unknown;
  password: unknown;
  /** Platform console only. */
  status?: unknown;
  billingCycle?: unknown;
}

/**
 * Validates the new-workspace form and creates the workspace with its owner (full access) in one
 * transaction. The owner signs in with workspace + username + password.
 */
export async function createWorkspace(
  input: NewWorkspaceInput,
  options: { allowActiveStatus: boolean }
): Promise<{ tenant: TenantOrganization; owner: UserProfile; db: DatabaseSchema }> {
  const organizationName = String(input.organizationName || "").trim().slice(0, 120);
  const slug = normalizeSlug(String(input.slug || organizationName));
  const ownerName = String(input.ownerName || "").trim().slice(0, 120);
  const ownerEmail = String(input.ownerEmail || "").trim().toLowerCase().slice(0, 200);
  const ownerUsername = normalizeUsername(String(input.ownerUsername || "")) || normalizeUsername(ownerEmail.split("@")[0]);
  const password = String(input.password || "");
  // P0-9: Public self-signup is always provisioned on a starter monthly trial; only platform admins can pick higher plans or ACTIVE status.
  const planId = (options.allowActiveStatus &&
  ["starter", "growth", "enterprise"].includes(String(input.planId))
    ? input.planId
    : "starter") as SubscriptionPlanId;
  const segment = (["RESTAURANT", "RETAIL", "HYBRID"].includes(String(input.segment))
    ? input.segment
    : "HYBRID") as "RESTAURANT" | "RETAIL" | "HYBRID";
  const status = options.allowActiveStatus && input.status === "ACTIVE" ? "ACTIVE" : "TRIALING";
  const billingCycle =
    options.allowActiveStatus && input.billingCycle === "ANNUAL" ? "ANNUAL" : "MONTHLY";

  if (organizationName.length < 2) throw new WorkspaceInputError("Business name must be at least 2 characters.");
  if (slug.length < 2) throw new WorkspaceInputError("Workspace ID must be at least 2 characters (letters, numbers, hyphens).");
  if (RESERVED_SLUGS.has(slug)) throw new WorkspaceInputError(`"${slug}" is reserved. Choose another workspace ID.`);
  if (ownerName.length < 2) throw new WorkspaceInputError("Owner's full name is required.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) throw new WorkspaceInputError("Enter a valid owner email address.");
  if (ownerUsername.length < 2) throw new WorkspaceInputError("Owner username must be at least 2 characters.");
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new WorkspaceInputError(`Owner password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const ownerUser: UserProfile = {
    id: `user-owner-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    tenantId: `ten-${slug}`,
    tenantSlug: slug,
    branchId: DEFAULT_BRANCH_ID,
    name: ownerName,
    username: ownerUsername,
    role: "ADMIN",
    membershipRole: "OWNER",
    isPlatformAdmin: false,
    title: "Owner",
    email: ownerEmail,
    pin: "",
    authType: "PASSWORD",
    isDemoAccount: false,
    passwordHash: hashPassword(password),
    passwordUpdatedInDb: true,
    avatarInitials: computeInitials(ownerName),
    badgeColor: "crimson",
    granularPermissions: ROLE_PERMISSION_MATRIX.ADMIN,
    permissions: buildRoleLegacyPermissions("ADMIN"),
  };

  try {
    const { tenant, db } = await provisionNewTenantWorkspaceAsync({
      organizationName,
      slug,
      segment,
      planId,
      ownerUser,
      status,
      billingCycle,
    });
    return { tenant, owner: ownerUser, db };
  } catch (err) {
    if (err instanceof Error && /already taken/.test(err.message)) throw new WorkspaceInputError(err.message);
    throw err;
  }
}
