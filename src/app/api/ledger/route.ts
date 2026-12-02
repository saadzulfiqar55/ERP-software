import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { assertTenantMutationOrigin } from "@/lib/config";
import { readErrorResponse, requireRequestActor } from "@/core/auth/request-actor";
import { readJournalPage } from "@/lib/db";
import { appendAuditLog, DEFAULT_BRANCH_ID } from "@/core/audit";
import {
  assertActorPermission,
  resolveAuthenticatedTenantId,
} from "@/core/auth";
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
import { toMinorUnits } from "@/core/money";
import {
  assertTenantFeature,
  SaaSEntitlementError,
} from "@/core/saas/entitlements";
import { sanitizeNoSqlPayload } from "@/core/validation";
import { PartyAccount, UserProfile } from "@/lib/types";
import { AccountingService } from "@/modules/accounting/accounting.service";

/**
 * GET /api/ledger?cursor=&limit=&partyId=
 * Pages through ledger entries, newest first, optionally for one party.
 */
export async function GET(request: Request) {
  try {
    const { tenant } = await requireRequestActor("accounting:ledger:view");
    const url = new URL(request.url);
    const page = await readJournalPage(tenant.id, "ledger", {
      cursor: url.searchParams.get("cursor"),
      limit: Number(url.searchParams.get("limit")) || 100,
      partyId: url.searchParams.get("partyId") || undefined,
    });
    return NextResponse.json(page);
  } catch (err) {
    return readErrorResponse(err);
  }
}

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
    const idempotencyKey = extractIdempotencyKey(request, body);
    const requestHash = idempotencyKey ? computeRequestFingerprint(body) : undefined;
    const actionKey = typeof body.action === "string" && body.action.trim() ? body.action.trim() : "POST_VOUCHER";

    let actorRef: UserProfile | null = null;
    let replayed = false;

    const { result, db } = await withTransaction(
      async (txDb, ctx) => {
        const actor = await assertActorPermission(txDb, "accounting:ledger:view");
        actorRef = actor;
        const tenantId = txDb.tenant.id;
        const scope = `LEDGER_MUTATION:${tenantId}:${actionKey}`;

        const cached = await lookupIdempotencyRecord(
          ctx,
          idempotencyKey,
          scope,
          requestHash
        );
        if (cached) {
          replayed = true;
          return cached.responseBody;
        }

        const commitAndRecord = async <T>(resPayload: T): Promise<T> => {
          await storeIdempotencyRecord(ctx, idempotencyKey, scope, 200, resPayload, requestHash);
          return resPayload;
        };

        // 1. Toggle Fiscal Period Lock (`accounting:period:close`)
        if (body.action === "TOGGLE_FISCAL_PERIOD") {
          await assertActorPermission(txDb, "accounting:period:close");
          assertTenantFeature(
            txDb.tenant,
            "fiscal_period_locks",
            "Fiscal Period Locking"
          );
          const targetKey = String(body.periodKey || "").trim();
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(targetKey)) {
            throw new Error('Fiscal period key must be in "YYYY-MM" format.');
          }
          const existingPeriods = txDb.fiscalPeriods || [];
          const hasTarget = existingPeriods.some((fp) => fp.periodKey === targetKey);
          if (hasTarget) {
            txDb.fiscalPeriods = existingPeriods.map((fp) =>
              fp.periodKey === targetKey
                ? {
                    ...fp,
                    tenantId,
                    isLocked: !fp.isLocked,
                    lockedAt: !fp.isLocked ? new Date().toISOString() : undefined,
                    lockedBy: !fp.isLocked
                      ? `${actor.name} (${actor.role})`
                      : undefined,
                  }
                : fp
            );
          } else {
            const [y, m] = targetKey.split("-").map(Number);
            const label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
              month: "long",
              year: "numeric",
              timeZone: "UTC",
            });
            txDb.fiscalPeriods = [
              {
                tenantId,
                periodKey: targetKey,
                label,
                isLocked: true,
                lockedAt: new Date().toISOString(),
                lockedBy: `${actor.name} (${actor.role})`,
              },
              ...existingPeriods,
            ];
          }
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "ACCOUNTING",
            action: "PERIOD_LOCK",
            entityType: "FiscalPeriod",
            entityId: targetKey,
            summary: `Toggled fiscal period lock for ${targetKey}.`,
          });
          return commitAndRecord({ action: "TOGGLE_FISCAL_PERIOD" });
        }

        assertTenantFeature(
          txDb.tenant,
          "khata_ledger",
          "Double-Entry Accounting & Khata Ledger"
        );

        // 2. Create a new Party Account
        if (body.action === "CREATE_PARTY") {
          await assertActorPermission(txDb, "accounting:journal:post");
          const name = String(body.name || "").trim();
          if (!name || name.length > 120) {
            throw new Error("Party name is required (max 120 characters).");
          }
          const partyType = body.type === "SUPPLIER" ? "SUPPLIER" : body.type === "CUSTOMER" ? "CUSTOMER" : null;
          if (!partyType) {
            throw new Error('Party type must be "CUSTOMER" or "SUPPLIER".');
          }
          const rawOpening = Number(body.openingBalance ?? 0);
          if (!Number.isFinite(rawOpening)) {
            throw new Error("Opening balance must be a finite number.");
          }
          const rawLimit = Number(body.creditLimit ?? 50000);
          if (!Number.isFinite(rawLimit) || rawLimit < 0) {
            throw new Error("Credit limit must be a non-negative number.");
          }
          const newParty: PartyAccount = {
            id: `party-${crypto.randomUUID()}`,
            tenantId,
            branchId: actor.branchId || DEFAULT_BRANCH_ID,
            name,
            nameUrdu: "",
            type: partyType,
            phone: String(body.phone || "-").trim().slice(0, 40) || "-",
            ntnOrCnic: String(body.ntnOrCnic || "").trim().slice(0, 40),
            creditLimit: rawLimit,
            currentBalance: rawOpening,
            currentBalanceMinor: toMinorUnits(rawOpening),
            notes: String(body.notes || "").trim().slice(0, 500),
            isArchived: false,
          };
          txDb.parties = [newParty, ...txDb.parties];
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "ACCOUNTING",
            action: "CREATE",
            entityType: "PartyAccount",
            entityId: newParty.id,
            summary: `Opened Khata account "${newParty.name}" (${newParty.type}).`,
          });
          return commitAndRecord({ party: newParty });
        }

        // 3. Edit an existing Party Account (profile metadata only — balances can only change via vouchers)
        if (body.action === "EDIT_PARTY") {
          await assertActorPermission(txDb, "accounting:journal:post");
          const rawParty = body.party as Partial<PartyAccount> | undefined;
          const targetId = String(rawParty?.id || "").trim();
          const existing = txDb.parties.find((p) => p.id === targetId && p.tenantId === tenantId);
          if (!existing) {
            throw new Error("Party account not found.");
          }
          const nextName =
            rawParty?.name !== undefined ? String(rawParty.name).trim() : existing.name;
          if (!nextName || nextName.length > 120) {
            throw new Error("Party name is required (max 120 characters).");
          }
          const nextLimit =
            rawParty?.creditLimit !== undefined ? Number(rawParty.creditLimit) : existing.creditLimit;
          if (!Number.isFinite(nextLimit) || nextLimit < 0) {
            throw new Error("Credit limit must be a non-negative number.");
          }
          const updated: PartyAccount = {
            ...existing,
            name: nextName,
            nameUrdu:
              rawParty?.nameUrdu !== undefined
                ? String(rawParty.nameUrdu).trim().slice(0, 120)
                : existing.nameUrdu,
            phone:
              rawParty?.phone !== undefined
                ? String(rawParty.phone).trim().slice(0, 40) || "-"
                : existing.phone,
            ntnOrCnic:
              rawParty?.ntnOrCnic !== undefined
                ? String(rawParty.ntnOrCnic).trim().slice(0, 40)
                : existing.ntnOrCnic,
            creditLimit: nextLimit,
            notes:
              rawParty?.notes !== undefined
                ? String(rawParty.notes).trim().slice(0, 500)
                : existing.notes,
          };
          txDb.parties = txDb.parties.map((p) => (p.id === targetId ? updated : p));
          // Ledger entries keep the party name they were posted with (history is immutable);
          // screens show the current name from the party record.
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "ACCOUNTING",
            action: "UPDATE",
            entityType: "PartyAccount",
            entityId: updated.id,
            summary: `Updated Khata account "${updated.name}".`,
          });
          return commitAndRecord({ party: updated });
        }

        // 4. Soft-Archive Party Account (`isArchived: true`)
        if (body.action === "DELETE_PARTY") {
          await assertActorPermission(txDb, "accounting:journal:reverse");
          const targetPartyId = body.partyId as string;
          AccountingService.archivePartySoft(txDb, targetPartyId, actor);
          return commitAndRecord({ archivedPartyId: targetPartyId });
        }

        // 5. Correct a posted voucher: reversal + new corrected voucher (never edited in place)
        if (body.action === "EDIT_ENTRY") {
          await assertActorPermission(txDb, "accounting:journal:reverse");
          await assertActorPermission(txDb, "accounting:journal:post");
          const { entryId, description, debit, credit } = body as {
            entryId: string;
            description: string;
            debit: number;
            credit: number;
          };
          await ctx.loadLedgerEntries([String(entryId || "")]);
          const { reversal, corrected } = AccountingService.correctEntry(
            txDb,
            String(entryId || ""),
            {
              debitPkr: Number(debit) || 0,
              creditPkr: Number(credit) || 0,
              description: typeof description === "string" ? description : undefined,
            },
            actor
          );
          return commitAndRecord({ entry: corrected, reversal, corrected });
        }

        // 6. Reverse a voucher. DELETE_ENTRY is kept for older clients and now also reverses:
        //    posted entries are never removed.
        if (body.action === "REVERSE_ENTRY" || body.action === "DELETE_ENTRY") {
          await assertActorPermission(txDb, "accounting:journal:reverse");
          const entryId = String(body.entryId || "");
          await ctx.loadLedgerEntries([entryId]);
          const reversal = AccountingService.reverseEntry(
            txDb,
            entryId,
            actor,
            body.action === "DELETE_ENTRY" ? "voided" : undefined
          );
          return commitAndRecord({ reversed: true, voided: body.action === "DELETE_ENTRY", reversal });
        }

        // 7. Default: Post Balanced Double-Entry Voucher
        await assertActorPermission(txDb, "accounting:journal:post");
        const entry = AccountingService.postVoucher(
          txDb,
          {
            partyId: body.partyId,
            debitPkr: Number(body.debit) || 0,
            creditPkr: Number(body.credit) || 0,
            description: body.description || "Ledger Voucher",
            paymentMode: body.paymentMode || "CASH",
            customVoucherNo: body.voucherNo,
          },
          actor
        );

        return commitAndRecord({ entry });
      },
      ["PARTIES", "LEDGER", "FISCAL_PERIODS", "IMMUTABLE_AUDIT_LOGS"],
      sessionTenantId
    );

    return NextResponse.json(
      {
        ...((result as object) || {}),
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
    const message =
      err instanceof Error ? err.message : "Failed to process ledger action";
    const status = message.includes("Access Denied")
      ? 403
      : message.includes("Authentication required")
      ? 401
      : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
