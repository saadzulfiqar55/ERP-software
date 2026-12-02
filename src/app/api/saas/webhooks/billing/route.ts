import crypto from "crypto";
import { NextResponse } from "next/server";
import { appendAuditLog } from "@/core/audit";
import { mapDataLayerError, withTransaction } from "@/core/db";
import {
  lookupIdempotencyRecord,
  storeIdempotencyRecord,
} from "@/core/idempotency";
import {
  buildTenantSubscription,
  SAAS_PLANS,
} from "@/core/saas/entitlements";
import { sanitizeNoSqlPayload } from "@/core/validation";
import { STACKLYRA_CONFIG } from "@/lib/config";
import { findTenantStrict } from "@/lib/db";
import { SubscriptionPlanId, TenantStatus, TenantSubscription } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/saas/webhooks/billing
 * Server-to-server billing lifecycle webhook (Stripe, Paddle, PayFast, Manual IBFT).
 *
 * Authentication & Replay Defense (all required):
 * - `BILLING_WEBHOOK_SECRET` must be configured on the server; otherwise every call returns 503.
 * - Body capped at 64 KB before parsing.
 * - Header `X-StackLyra-Timestamp`: Unix time in seconds, within ±5 minutes of server time.
 * - Header `X-StackLyra-Signature`: lowercase hex HMAC-SHA256 of `${timestamp}.${rawBody}`.
 * - Event deduplication via `stacklyra_idempotency` keyed by `eventId` (or payload SHA-256).
 */
const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;
const MAX_WEBHOOK_BYTES = 64 * 1024;
const VALID_TENANT_STATUSES: TenantStatus[] = [
  "TRIALING",
  "ACTIVE",
  "PAST_DUE",
  "SUSPENDED",
];
const VALID_PROVIDERS: TenantSubscription["provider"][] = [
  "STRIPE",
  "PADDLE",
  "PAYFAST",
  "MANUAL_IBFT",
  "TRIAL",
];

export async function POST(request: Request) {
  try {
    const secret = STACKLYRA_CONFIG.billingWebhookSecret;
    if (!secret) {
      return NextResponse.json(
        { error: "Billing webhook is not configured on this server." },
        { status: 503 }
      );
    }

    const contentLength = Number(request.headers.get("content-length") || "0");
    if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_BYTES) {
      return NextResponse.json(
        { error: "Webhook payload exceeds 64 KB limit." },
        { status: 413 }
      );
    }

    const rawText = await request.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_WEBHOOK_BYTES) {
      return NextResponse.json(
        { error: "Webhook payload exceeds 64 KB limit." },
        { status: 413 }
      );
    }

    const signature = (
      request.headers.get("x-stacklyra-signature")?.trim() || ""
    ).toLowerCase();
    const timestampHeader =
      request.headers.get("x-stacklyra-timestamp")?.trim() || "";
    const timestamp = Number(timestampHeader);
    const nowSeconds = Math.floor(Date.now() / 1000);

    if (
      !/^\d+$/.test(timestampHeader) ||
      Math.abs(nowSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS
    ) {
      return NextResponse.json(
        { error: "Missing or expired billing webhook timestamp." },
        { status: 401 }
      );
    }

    const expectedHmac = crypto
      .createHmac("sha256", secret)
      .update(`${timestampHeader}.${rawText}`)
      .digest("hex");

    const isAuthorized =
      /^[0-9a-f]{64}$/.test(signature) &&
      crypto.timingSafeEqual(
        Buffer.from(signature, "hex"),
        Buffer.from(expectedHmac, "hex")
      );

    if (!isAuthorized) {
      return NextResponse.json(
        { error: "Invalid billing webhook signature." },
        { status: 401 }
      );
    }

    const body = sanitizeNoSqlPayload(JSON.parse(rawText));
    const tenantIdentifier = String(
      body.tenantId || body.tenantSlug || ""
    ).trim();
    const tenant = await findTenantStrict(tenantIdentifier);

    if (!tenant) {
      return NextResponse.json(
        { error: `Tenant "${tenantIdentifier}" not found.` },
        { status: 404 }
      );
    }

    const eventType = String(
      body.event || "subscription.activated"
    ).toLowerCase();
    const eventKey =
      typeof body.eventId === "string" && body.eventId.trim().length > 0
        ? body.eventId.trim().slice(0, 100)
        : crypto
            .createHash("sha256")
            .update(`${timestampHeader}.${rawText}`)
            .digest("hex");

    const providerRaw = String(body.provider || "STRIPE").toUpperCase() as TenantSubscription["provider"];
    const provider: TenantSubscription["provider"] = VALID_PROVIDERS.includes(providerRaw)
      ? providerRaw
      : "STRIPE";

    // Read the current plan/status, deduplicate event, and write under the tenant lock.
    const { result } = await withTransaction(
      async (txDb, ctx) => {
        const scope = `BILLING_WEBHOOK:${txDb.tenant.id}`;
        const existing = await lookupIdempotencyRecord(ctx, eventKey, scope);
        if (existing) {
          return {
            ...(existing.responseBody as Record<string, unknown>),
            duplicate: true,
          };
        }

        const current = txDb.tenant;
        const planId = (
          SAAS_PLANS[body.planId as SubscriptionPlanId]
            ? body.planId
            : current.planId
        ) as SubscriptionPlanId;

        let billingStatus: TenantStatus =
          current.subscription?.status &&
          VALID_TENANT_STATUSES.includes(current.subscription.status)
            ? current.subscription.status
            : "ACTIVE";

        if (
          eventType === "subscription.activated" ||
          eventType === "checkout.completed" ||
          eventType === "invoice.paid"
        ) {
          billingStatus = "ACTIVE";
        } else if (eventType === "invoice.payment_failed") {
          billingStatus = "PAST_DUE";
        } else if (
          eventType === "subscription.suspended" ||
          eventType === "subscription.canceled"
        ) {
          billingStatus = "SUSPENDED";
        } else if (
          VALID_TENANT_STATUSES.includes(String(body.status) as TenantStatus)
        ) {
          billingStatus = body.status as TenantStatus;
        }

        // Preserve platform hold (PAUSED/DELETED) on tenant.status while keeping billing state
        // accurate on subscription.status so resuming never promotes a cancelled account to ACTIVE.
        const platformHold = current.status === "PAUSED" || current.status === "DELETED";
        const nextTenantStatus: TenantStatus = platformHold ? current.status : billingStatus;

        const updatedSub = buildTenantSubscription(
          planId,
          billingStatus,
          body.billingCycle === "ANNUAL" ? "ANNUAL" : "MONTHLY",
          provider
        );
        if (body.externalSubscriptionId) {
          updatedSub.externalSubscriptionId = String(body.externalSubscriptionId).slice(0, 120);
        }

        txDb.tenant = {
          ...current,
          planId,
          status: nextTenantStatus,
          subscription: updatedSub,
          updatedAt: new Date().toISOString(),
        };

        appendAuditLog(txDb, {
          tenantId: current.id,
          actorId: "system-billing-webhook",
          actorName: `Billing Webhook (${provider})`,
          actorRole: "ADMIN",
          module: "SETTINGS",
          action: "UPDATE",
          entityType: "TenantSubscription",
          entityId: eventKey,
          summary: `Processed billing event "${eventType}" (${planId}, billing=${billingStatus}, tenant=${nextTenantStatus}).`,
        });

        const responsePayload = {
          received: true,
          event: eventType,
          eventId: eventKey,
          tenantId: txDb.tenant.id,
          slug: txDb.tenant.slug,
          planId: txDb.tenant.planId,
          status: txDb.tenant.status,
          billingStatus,
        };
        await storeIdempotencyRecord(ctx, eventKey, scope, 200, responsePayload);
        return responsePayload;
      },
      ["SETTINGS", "IMMUTABLE_AUDIT_LOGS"],
      tenant.id,
      { readBack: false }
    );

    return NextResponse.json(result);
  } catch (err) {
    const dataLayer = mapDataLayerError(err);
    if (dataLayer) {
      return NextResponse.json(dataLayer.body, { status: dataLayer.status });
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Webhook processing failed",
      },
      { status: 400 }
    );
  }
}
