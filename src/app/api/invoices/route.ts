import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { assertTenantMutationOrigin } from "@/lib/config";
import { appendAuditLog } from "@/core/audit";
import {
  assertActorPermission,
  resolveAuthenticatedTenantId,
} from "@/core/auth";
import { mapDataLayerError, nextSequentialNumber, withTransaction } from "@/core/db";
import {
  computeRequestFingerprint,
  extractIdempotencyKey,
  idempotencyResponseHeaders,
  lookupIdempotencyRecord,
  mapIdempotencyError,
  storeIdempotencyRecord,
} from "@/core/idempotency";
import {
  assertTenantFeature,
  SaaSEntitlementError,
} from "@/core/saas/entitlements";
import { sanitizeNoSqlPayload } from "@/core/validation";
import { ERPInvoice } from "@/lib/mock/erp-data";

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
    const action = String(body.action || "");
    const idempotencyKey = extractIdempotencyKey(request, body);
    const requestHash = idempotencyKey ? computeRequestFingerprint(body) : undefined;
    let replayed = false;

    const { db } = await withTransaction(
      async (txDb, ctx) => {
        assertTenantFeature(txDb.tenant, "invoices", "Invoicing Module");
        const tenantId = txDb.tenant.id;
        const scope = `INVOICE_MUTATION:${tenantId}:${action || "UNKNOWN"}`;
        const cached = await lookupIdempotencyRecord(ctx, idempotencyKey, scope, requestHash);
        if (cached) {
          replayed = true;
          return cached.responseBody;
        }
        const currentList: ERPInvoice[] = txDb.erpInvoices ?? [];

        if (action === "VOID" || action === "DELETE") {
          const actor = await assertActorPermission(txDb, "invoices:delete");
          const invoiceId = String(body.invoiceId || "");
          const target = currentList.find((i) => i.id === invoiceId);
          if (!target) {
            throw new Error("Invoice not found.");
          }

          if (action === "DELETE") {
            // Only drafts were never issued to a customer; anything sent or paid is voided.
            if (target.status !== "DRAFT") {
              throw new Error(
                `Invoice ${target.invoiceNumber} is ${target.status.toLowerCase()} and cannot be deleted. Void it instead.`
              );
            }
            txDb.erpInvoices = currentList.filter((i) => i.id !== invoiceId);
            appendAuditLog(txDb, {
              tenantId,
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              module: "ACCOUNTING",
              action: "REVERSE_VOID",
              entityType: "ERPInvoice",
              entityId: invoiceId,
              summary: `Super Admin deleted invoice ${target.invoiceNumber} (${target.customerName}).`,
            });
          } else {
            txDb.erpInvoices = currentList.map((i) =>
              i.id === invoiceId ? { ...i, status: "CANCELLED" } : i
            );
            appendAuditLog(txDb, {
              tenantId,
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              module: "ACCOUNTING",
              action: "REVERSE_VOID",
              entityType: "ERPInvoice",
              entityId: invoiceId,
              summary: `Super Admin voided invoice ${target.invoiceNumber}.`,
            });
          }
          await storeIdempotencyRecord(ctx, idempotencyKey, scope, 200, { ok: true }, requestHash);
          return true;
        }

        const actor = await assertActorPermission(txDb, "pos:sale:create");

        if (action === "CREATE") {
          const rawInv = body.invoice as Partial<ERPInvoice> | undefined;
          if (!rawInv || typeof rawInv !== "object") {
            throw new Error("Invoice payload is required.");
          }
          const customerName = String(rawInv.customerName || "").trim();
          if (!customerName || customerName.length > 160) {
            throw new Error("Customer name is required (max 160 characters).");
          }
          const amountMinor = Math.round(Number(rawInv.amountMinor ?? 0));
          if (!Number.isFinite(amountMinor) || amountMinor < 0) {
            throw new Error("Invoice amount must be a non-negative number.");
          }
          const currency = rawInv.currency === "USD" ? "USD" : "PKR";
          const status = rawInv.status === "SENT" ? "SENT" : "DRAFT";
          const requestedId = typeof rawInv.id === "string" ? rawInv.id.trim() : "";
          const idExists = requestedId && currentList.some((i) => i.id === requestedId);
          const id = requestedId && !idExists ? requestedId : `inv-${crypto.randomUUID()}`;
          const requestedNumber = typeof rawInv.invoiceNumber === "string" ? rawInv.invoiceNumber.trim() : "";
          const numberExists =
            requestedNumber && currentList.some((i) => i.invoiceNumber === requestedNumber);
          const invoiceNumber =
            requestedNumber && !numberExists
              ? requestedNumber
              : nextSequentialNumber(
                  txDb,
                  "INVOICE",
                  txDb.tenant.invoicePrefix || "INV",
                  new Date().getFullYear()
                );

          const inv: ERPInvoice = {
            ...(rawInv as ERPInvoice),
            id,
            invoiceNumber,
            customerName,
            currency,
            status,
            amountMinor,
          };
          txDb.erpInvoices = [inv, ...currentList];
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "POS",
            action: "CREATE",
            entityType: "ERPInvoice",
            entityId: inv.id,
            summary: `Created invoice ${inv.invoiceNumber} for ${inv.customerName} (${inv.status}).`,
          });
        } else if (action === "MARK_PAID") {
          const approver = await assertActorPermission(txDb, "pos:discount:override");
          const invoiceId = String(body.invoiceId || "").trim();
          const target = currentList.find((i) => i.id === invoiceId);
          if (!target) {
            throw new Error("Invoice not found.");
          }
          if (target.status === "CANCELLED") {
            throw new Error(
              `Invoice ${target.invoiceNumber} is voided and cannot be marked paid.`
            );
          }
          txDb.erpInvoices = currentList.map((i) =>
            i.id === invoiceId ? { ...i, status: "PAID" } : i
          );
          appendAuditLog(txDb, {
            tenantId,
            actorId: approver.id,
            actorName: approver.name,
            actorRole: approver.role,
            module: "ACCOUNTING",
            action: "UPDATE",
            entityType: "ERPInvoice",
            entityId: target.id,
            summary: `Marked invoice ${target.invoiceNumber} (${target.customerName}) as PAID.`,
          });
        } else if (action === "BULK_MARK_SENT") {
          if (!Array.isArray(body.invoiceIds)) {
            throw new Error("invoiceIds must be an array of invoice IDs.");
          }
          const ids = new Set(body.invoiceIds.map((x: unknown) => String(x)));
          let updatedCount = 0;
          txDb.erpInvoices = currentList.map((i) => {
            if (!ids.has(i.id)) return i;
            // Never un-void CANCELLED invoices or downgrade PAID invoices
            if (i.status === "CANCELLED" || i.status === "PAID") return i;
            updatedCount++;
            return { ...i, status: "SENT" };
          });
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "POS",
            action: "UPDATE",
            entityType: "ERPInvoice",
            entityId: "BULK",
            summary: `Marked ${updatedCount} invoice(s) as SENT.`,
          });
        } else if (action === "DUPLICATE") {
          const rawDup = body.invoice as Partial<ERPInvoice> | undefined;
          if (!rawDup || typeof rawDup !== "object") {
            throw new Error("Invoice payload is required to duplicate.");
          }
          const id = `inv-${crypto.randomUUID()}`;
          const invoiceNumber = nextSequentialNumber(
            txDb,
            "INVOICE",
            txDb.tenant.invoicePrefix || "INV",
            new Date().getFullYear()
          );
          const dup: ERPInvoice = {
            ...(rawDup as ERPInvoice),
            id,
            invoiceNumber,
            status: "DRAFT",
          };
          txDb.erpInvoices = [dup, ...currentList];
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "POS",
            action: "CREATE",
            entityType: "ERPInvoice",
            entityId: dup.id,
            summary: `Duplicated invoice as draft ${dup.invoiceNumber} (${dup.customerName}).`,
          });
        } else {
          throw new Error(`Unsupported invoice action: ${action}`);
        }

        await storeIdempotencyRecord(ctx, idempotencyKey, scope, 200, { ok: true }, requestHash);
        return true;
      },
      ["INVOICES", "IMMUTABLE_AUDIT_LOGS"],
      sessionTenantId
    );

    return NextResponse.json(
      {
        erpInvoices: db.erpInvoices || [],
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
    const message =
      err instanceof Error ? err.message : "Failed to update invoices";
    const status = message.includes("Access Denied")
      ? 403
      : message.includes("Authentication required")
      ? 401
      : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
