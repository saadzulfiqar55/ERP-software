import { NextResponse } from "next/server";
import { assertActorPermission, resolveAuthenticatedTenantId } from "@/core/auth";
import { buildScopedStateResponse } from "@/core/auth/state-scoper";
import { mapDataLayerError, withTransaction } from "@/core/db";
import {
  computeRequestFingerprint,
  extractIdempotencyKey,
  idempotencyResponseHeaders,
  lookupIdempotencyRecord,
  mapIdempotencyError,
  storeIdempotencyRecord,
} from "@/core/idempotency";
import { SaaSEntitlementError } from "@/core/saas/entitlements";
import { sanitizeNoSqlPayload } from "@/core/validation";
import { assertTenantMutationOrigin } from "@/lib/config";
import { getReadyDatabase } from "@/lib/db";
import { decryptTenantSecret } from "@/lib/platform-crypto";
import { readOrderById, stampOrderVoided } from "@/lib/postgres";
import {
  dispatchPRAInvoice,
  resolveFiscalMode,
  resolveLocalImsEndpoint,
} from "@/lib/pra-client";
import { UserProfile } from "@/lib/types";
import { POSService } from "@/modules/pos/pos.service";

export const dynamic = "force-dynamic";

/**
 * POST /api/orders/void
 * P0-3: Voids/refunds a completed POS order (Manager/Admin with `pos:sale:void`):
 * - Restores retail stock, posts a balanced mirrored GL reversal, updates Khata & open shift
 * - Stamps the original order row via the tamper-proof one-way `stacklyra.order_void` trigger
 * - Emits a PRA/FBR Credit Note payload (`InvoiceType: 3`, `RefUSIN`), and dispatches it in CLOUD_API mode
 */
export async function POST(request: Request) {
  try {
    const originBlocked = assertTenantMutationOrigin(request);
    if (originBlocked) return originBlocked;

    const sessionTenantId = await resolveAuthenticatedTenantId();
    if (!sessionTenantId) {
      return NextResponse.json(
        { error: "Authentication required: Sign in with an active workspace profile." },
        { status: 401 }
      );
    }

    const rawBody = await request.json();
    const body = sanitizeNoSqlPayload(rawBody);
    const orderId = String(body.orderId || "").trim();
    const reason = String(body.reason || "").trim();
    if (!orderId) {
      return NextResponse.json({ error: "orderId is required." }, { status: 400 });
    }

    const idempotencyKey = extractIdempotencyKey(request, body);
    const requestHash = idempotencyKey ? computeRequestFingerprint(body) : undefined;

    const sql = await getReadyDatabase();
    const targetOrder = await readOrderById(sql, sessionTenantId, orderId);
    if (!targetOrder) {
      return NextResponse.json({ error: "Order not found in this workspace." }, { status: 404 });
    }

    let actorRef: UserProfile | null = null;
    let replayed = false;

    const { result, db } = await withTransaction(
      async (txDb, ctx) => {
        const actor = await assertActorPermission(txDb, "pos:sale:void");
        actorRef = actor;
        const scope = `POS_ORDER_VOID:${txDb.tenant.id}:${orderId}`;

        const cached = await lookupIdempotencyRecord(ctx, idempotencyKey, scope, requestHash);
        if (cached) {
          replayed = true;
          return cached.responseBody as ReturnType<typeof POSService.voidSaleTransaction>;
        }

        const voidResult = POSService.voidSaleTransaction(txDb, targetOrder, reason, actor);

        await storeIdempotencyRecord(ctx, idempotencyKey, scope, 200, voidResult, requestHash);
        return voidResult;
      },
      ["PRODUCTS", "PARTIES", "LEDGER", "CASHIER_SHIFTS", "IMMUTABLE_AUDIT_LOGS"],
      sessionTenantId
    );

    // Apply the tamper-proof one-way void stamp on stacklyra_orders outside the outer lock
    let finalVoidedOrder = result.voidedOrder;
    if (!replayed) {
      const stamped = await stampOrderVoided(sql, sessionTenantId, orderId, {
        voidedAt: result.voidedOrder.voidedAt || new Date().toISOString(),
        voidedBy: result.voidedOrder.voidedBy || "",
        voidReason: result.voidedOrder.voidReason || reason || "Voided",
        voidCreditNoteNumber: result.creditNoteNumber,
      });
      if (stamped) {
        finalVoidedOrder = stamped;
        db.orders = db.orders.map((o) => (o.id === stamped.id ? stamped : o));
      }
    }

    // If CLOUD_API mode and original order was fiscalized, dispatch the Credit Note (InvoiceType 3)
    const fiscalMode = resolveFiscalMode(db.praConfig);
    let praCreditNoteResult = null;
    if (!replayed && fiscalMode === "CLOUD_API" && targetOrder.praSyncStatus === "SYNCED") {
      const decryptedToken = decryptTenantSecret(db.praConfig.apiToken);
      praCreditNoteResult = await dispatchPRAInvoice(
        result.creditNotePraPayload,
        db.praConfig,
        decryptedToken
      );
    }

    return NextResponse.json(
      {
        order: finalVoidedOrder,
        creditNoteNumber: result.creditNoteNumber,
        creditNotePraPayload: result.creditNotePraPayload,
        praCreditNoteResult,
        fiscalMode,
        ...(fiscalMode === "LOCAL_IMS"
          ? { localImsUrl: resolveLocalImsEndpoint(db.praConfig) }
          : {}),
        db: buildScopedStateResponse(db, actorRef),
      },
      { headers: idempotencyResponseHeaders(replayed) }
    );
  } catch (err) {
    const idemErr = mapIdempotencyError(err);
    if (idemErr) {
      return NextResponse.json(idemErr.body, { status: idemErr.status });
    }
    const dataLayer = mapDataLayerError(err);
    if (dataLayer) {
      return NextResponse.json(dataLayer.body, { status: dataLayer.status });
    }
    if (err instanceof SaaSEntitlementError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    const message = err instanceof Error ? err.message : "Failed to void POS order";
    const status = message.includes("Access Denied")
      ? 403
      : message.includes("Authentication required")
      ? 401
      : message.includes("already voided")
      ? 409
      : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
