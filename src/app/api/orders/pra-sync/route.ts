import { NextResponse } from "next/server";
import { appendAuditLog } from "@/core/audit";
import { assertActorPermission, resolveAuthenticatedTenantId } from "@/core/auth";
import { mapDataLayerError, withTransaction } from "@/core/db";
import {
  computeRequestFingerprint,
  extractIdempotencyKey,
  idempotencyResponseHeaders,
  lookupIdempotencyRecord,
  mapIdempotencyError,
  storeIdempotencyRecord,
} from "@/core/idempotency";
import { assertTenantWriteActive, SaaSEntitlementError } from "@/core/saas/entitlements";
import { sanitizeNoSqlPayload } from "@/core/validation";
import { assertTenantMutationOrigin } from "@/lib/config";
import { getReadyDatabase, readDbAsync } from "@/lib/db";
import { decryptTenantSecret } from "@/lib/platform-crypto";
import { readOrderById, stampOrderFiscalResult } from "@/lib/postgres";
import {
  buildFiscalQrPayload,
  buildPRAPayload,
  dispatchPRAInvoice,
  isSafePublicHttpsEndpoint,
  parsePosId,
  resolveCloudEndpoint,
  resolveFiscalAuthority,
  resolveFiscalMode,
  resolveLocalImsEndpoint,
} from "@/lib/pra-client";

export const dynamic = "force-dynamic";

const VALID_FISCAL_INVOICE_PATTERN = /^[\x21-\x7E]{4,64}$/;

/**
 * POST /api/orders/pra-sync
 * Multi-tenant PRA Punjab & FBR Pakistan fiscal reconciliation endpoint:
 * - `STAMP_LOCAL`: Native Windows POS app stamps an official InvoiceNumber returned by local `IMS.exe` (localhost:8524).
 * - `RETRY_CLOUD`: Retries live HTTPS dispatch (`ims.pral.com.pk` or `gw.fbr.gov.pk`) for a `PENDING_OFFLINE` / `FAILED` order.
 * - `TEST_CONNECTION`: Validates tenant PRA/FBR settings and probes Cloud gateway reachability (without posting a real invoice).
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
    const action = String(body.action || "").trim().toUpperCase();

    if (action === "TEST_CONNECTION") {
      const db = await readDbAsync(sessionTenantId);
      await assertActorPermission(db, "settings:pra:manage");
      const authority = resolveFiscalAuthority(db.praConfig);
      const mode = resolveFiscalMode(db.praConfig);
      const posIdInt = parsePosId(db.praConfig.posId);
      const cloudUrl = resolveCloudEndpoint(db.praConfig);
      const localUrl = resolveLocalImsEndpoint(db.praConfig);
      const hasToken = Boolean(decryptTenantSecret(db.praConfig.apiToken));

      const checks: Array<{ label: string; ok: boolean; detail: string }> = [
        {
          label: "Tax Authority",
          ok: true,
          detail: authority === "FBR_PAKISTAN" ? "FBR Pakistan (Tier-1 Retail)" : "PRA Punjab (e-IMS)",
        },
        {
          label: "POS ID",
          ok: posIdInt > 0,
          detail: posIdInt > 0 ? `Numeric POSID ${posIdInt}` : "Missing or non-numeric POS ID",
        },
        {
          label: "Integration Mode",
          ok: true,
          detail:
            mode === "CLOUD_API"
              ? "Direct Cloud API (Server-to-Server HTTPS)"
              : mode === "LOCAL_IMS"
              ? `Local PRA/FBR IMS Service (${localUrl})`
              : "Simulated Sandbox Preview",
        },
      ];

      if (mode === "CLOUD_API") {
        const urlSafe = isSafePublicHttpsEndpoint(cloudUrl);
        checks.push({
          label: "Cloud Endpoint URL",
          ok: urlSafe,
          detail: urlSafe ? cloudUrl : "Must be a valid public HTTPS URL",
        });
        checks.push({
          label: "Bearer API Token",
          ok: hasToken,
          detail: hasToken ? "Encrypted token configured on server" : "Missing API Bearer token",
        });

        let reachable = false;
        let reachDetail = "Skipped (invalid URL)";
        if (urlSafe) {
          const t0 = Date.now();
          try {
            // Non-destructive HEAD/OPTIONS probe to verify DNS + TLS reachability without posting a taxable invoice.
            const probe = await fetch(cloudUrl, {
              method: "OPTIONS",
              signal: AbortSignal.timeout(5_000),
            });
            reachable = probe.status < 500;
            reachDetail = `Gateway responded (HTTP ${probe.status}) in ${Date.now() - t0}ms`;
          } catch (probeErr) {
            reachDetail =
              probeErr instanceof Error
                ? `Unreachable (${probeErr.message})`
                : "Gateway unreachable";
          }
        }
        checks.push({
          label: "Gateway Reachability",
          ok: reachable,
          detail: reachDetail,
        });
      }

      const ok = checks.every((c) => c.ok);
      return NextResponse.json({
        ok,
        authority,
        mode,
        cloudEndpoint: cloudUrl,
        localImsUrl: localUrl,
        checks,
      });
    }

    const orderId = String(body.orderId || "").trim();
    if (!orderId) {
      return NextResponse.json({ error: "orderId is required." }, { status: 400 });
    }

    const idempotencyKey = extractIdempotencyKey(request, body);
    const requestHash = idempotencyKey ? computeRequestFingerprint(body) : undefined;

    if (action === "STAMP_LOCAL") {
      const praInvoiceNumber = String(body.praInvoiceNumber || "").trim();
      const responseCode = String(body.responseCode || "100").trim().slice(0, 32);
      if (
        !VALID_FISCAL_INVOICE_PATTERN.test(praInvoiceNumber) ||
        praInvoiceNumber.startsWith("SIM-") ||
        praInvoiceNumber.startsWith("PENDING-")
      ) {
        return NextResponse.json(
          { error: "Provide a valid official PRA/FBR InvoiceNumber issued by local IMS.exe." },
          { status: 400 }
        );
      }

      const db = await readDbAsync(sessionTenantId);
      const actor = await assertActorPermission(db, "pos:sale:create");
      assertTenantWriteActive(db.tenant);

      const sql = await getReadyDatabase();
      const existingOrder = await readOrderById(sql, sessionTenantId, orderId);
      if (!existingOrder) {
        return NextResponse.json({ error: "Order not found in this workspace." }, { status: 404 });
      }

      if (existingOrder.praSyncStatus === "SYNCED") {
        if (existingOrder.praInvoiceNumber === praInvoiceNumber) {
          return NextResponse.json(
            { order: existingOrder, alreadySynced: true },
            { headers: idempotencyResponseHeaders(true) }
          );
        }
        return NextResponse.json(
          {
            error: `Order ${existingOrder.invoiceNumber} is already fiscalized with PRA # ${existingOrder.praInvoiceNumber}.`,
          },
          { status: 409 }
        );
      }

      const qrPayload = buildFiscalQrPayload(
        praInvoiceNumber,
        true,
        db.praConfig,
        existingOrder.taxBreakdown.grandTotal,
        existingOrder.taxBreakdown.totalSalesTax
      );

      const stamped = await stampOrderFiscalResult(sql, sessionTenantId, orderId, {
        praInvoiceNumber,
        praQrPayload: qrPayload,
        praSyncStatus: "SYNCED",
        praResponseCode: responseCode,
      });
      if (!stamped) {
        return NextResponse.json({ error: "Order not found in this workspace." }, { status: 404 });
      }

      let replayed = false;
      await withTransaction(
        async (txDb, ctx) => {
          const scope = `PRA_STAMP_LOCAL:${txDb.tenant.id}:${orderId}`;
          const cached = await lookupIdempotencyRecord(ctx, idempotencyKey, scope, requestHash);
          if (cached) {
            replayed = true;
            return;
          }
          appendAuditLog(txDb, {
            tenantId: txDb.tenant.id,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "POS",
            action: "UPDATE",
            entityType: "Order",
            entityId: stamped.id,
            summary: `Stamped Local IMS fiscal invoice # ${praInvoiceNumber} onto order ${stamped.invoiceNumber}.`,
          });
          await storeIdempotencyRecord(ctx, idempotencyKey, scope, 200, { order: stamped }, requestHash);
        },
        ["IMMUTABLE_AUDIT_LOGS"],
        sessionTenantId
      );

      return NextResponse.json(
        { order: stamped },
        { headers: idempotencyResponseHeaders(replayed) }
      );
    }

    if (action === "RETRY_CLOUD") {
      const db = await readDbAsync(sessionTenantId);
      const actor = await assertActorPermission(db, "pos:sale:create");
      assertTenantWriteActive(db.tenant);

      const mode = resolveFiscalMode(db.praConfig);
      if (mode !== "CLOUD_API") {
        return NextResponse.json(
          {
            error:
              mode === "LOCAL_IMS"
                ? "Workspace uses Local IMS (localhost:8524). Retry fiscalization from the Windows POS app."
                : "Enable Cloud API mode in Settings → Tax & PRA before dispatching live invoices.",
          },
          { status: 400 }
        );
      }

      const sql = await getReadyDatabase();
      const existingOrder = await readOrderById(sql, sessionTenantId, orderId);
      if (!existingOrder) {
        return NextResponse.json({ error: "Order not found in this workspace." }, { status: 404 });
      }
      if (existingOrder.praSyncStatus === "SYNCED") {
        return NextResponse.json({
          order: existingOrder,
          alreadySynced: true,
        });
      }

      const payload = buildPRAPayload(existingOrder, db.praConfig);
      const decryptedToken = decryptTenantSecret(db.praConfig.apiToken);
      const fiscalResult = await dispatchPRAInvoice(payload, db.praConfig, decryptedToken);

      const stamped = await stampOrderFiscalResult(sql, sessionTenantId, orderId, {
        praInvoiceNumber: fiscalResult.praInvoiceNumber,
        praQrPayload: fiscalResult.praQrPayload,
        praSyncStatus: fiscalResult.praSyncStatus,
        praResponseCode: fiscalResult.responseCode,
      });

      if (stamped && fiscalResult.praSyncStatus === "SYNCED") {
        await withTransaction(
          async (txDb) => {
            appendAuditLog(txDb, {
              tenantId: txDb.tenant.id,
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              module: "POS",
              action: "UPDATE",
              entityType: "Order",
              entityId: stamped.id,
              summary: `Cloud fiscalized order ${stamped.invoiceNumber} -> ${stamped.praInvoiceNumber} (Code ${fiscalResult.responseCode}).`,
            });
          },
          ["IMMUTABLE_AUDIT_LOGS"],
          sessionTenantId
        );
      }

      return NextResponse.json({
        order: stamped || existingOrder,
        fiscalResult,
      });
    }

    return NextResponse.json(
      { error: `Unknown pra-sync action "${action}". Use STAMP_LOCAL, RETRY_CLOUD, or TEST_CONNECTION.` },
      { status: 400 }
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
    const message = err instanceof Error ? err.message : "Fiscal sync failed";
    const status = message.includes("Access Denied")
      ? 403
      : message.includes("Authentication required")
      ? 401
      : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
