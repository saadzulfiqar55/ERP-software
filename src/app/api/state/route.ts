import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { assertTenantMutationOrigin } from "@/lib/config";
import { readPlatformSession } from "@/core/platform";
import { appendAuditLog, DEFAULT_BRANCH_ID, DEFAULT_TENANT_ID } from "@/core/audit";
import {
  assertActorPermission,
  resolveAuthenticatedTenantId,
  tryResolveOptionalActor,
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
  assertTenantWriteActive,
  SaaSEntitlementError,
} from "@/core/saas/entitlements";
import { sanitizeNoSqlPayload } from "@/core/validation";
import { applyBrandingUpdate } from "@/core/saas/branding";
import { findTenantStrict, getEnvDatabaseConfig, readDbAsync, readTenantAuthView } from "@/lib/db";
import { encryptTenantSecret } from "@/lib/platform-crypto";
import {
  defaultCloudEndpointForAuthority,
  isSafePublicHttpsEndpoint,
  LOCAL_IMS_ENDPOINT,
  resolveFiscalAuthority,
  resolveFiscalMode,
} from "@/lib/pra-client";
import {
  normalizePostgresUri,
  pingPostgresConnection,
  PostgresSyncSection,
} from "@/lib/postgres";
import { StockLevelMonitorItem } from "@/lib/mock/erp-data";
import {
  CashierShift,
  MongoDBConfig,
  PRAConfig,
  Product,
  UserProfile,
} from "@/lib/types";
import { assertSafeProductImageUrl, InventoryService } from "@/modules/inventory/inventory.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return await handleGet(request);
  } catch (err) {
    const dataLayer = mapDataLayerError(err);
    if (dataLayer) {
      return NextResponse.json(dataLayer.body, { status: dataLayer.status });
    }
    console.error("[api] GET failed:", err);
    return NextResponse.json({ error: "Request failed." }, { status: 500 });
  }
}

async function handleGet(request: Request) {
  const url = new URL(request.url);

  // Strictly prefer the session-derived tenantId when authenticated
  const sessionTenantId = await resolveAuthenticatedTenantId();

  if (sessionTenantId) {
    const db = await readDbAsync(sessionTenantId);
    if (db.tenant.status === "PAUSED" || db.tenant.status === "DELETED") {
      return NextResponse.json(
        { authenticated: false, error: "This workspace is not active. Contact StackLyra support." },
        { status: 403 }
      );
    }
    const actor = await tryResolveOptionalActor(db);
    return NextResponse.json(buildScopedStateResponse(db, actor));
  }

  // Signed out: nothing about any workspace is public (no staff list, no names, no plans).
  void url;
  return NextResponse.json({ authenticated: false });
}

export async function PUT(request: Request) {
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

    // Network calls must not run while the tenant write lock is held — and only run if caller is platform admin.
    let dbPing: Awaited<ReturnType<typeof pingPostgresConnection>> | null = null;
    if (body.mongoConfig) {
      if (!(await readPlatformSession())) {
        return NextResponse.json(
          { error: "RBAC Access Denied: database connection settings are managed by the StackLyra platform." },
          { status: 403 }
        );
      }
      dbPing = await pingPostgresConnection(getEnvDatabaseConfig().uri);
    }

    let resolvedActor: UserProfile | null = null;
    let replayed = false;
    const touchedSections = new Set<PostgresSyncSection>();

    const { db } = await withTransaction(
      async (txDb, ctx) => {
        assertTenantWriteActive(txDb.tenant);
        const tenantId = txDb.tenant.id;
        const scope = `STATE_MUTATION:${tenantId}`;

        const cached = await lookupIdempotencyRecord(ctx, idempotencyKey, scope, requestHash);
        if (cached) {
          replayed = true;
          return true;
        }

        if (body.praConfig) {
          const actor = await assertActorPermission(txDb, "settings:pra:manage");
          resolvedActor = actor;
          const incoming = body.praConfig as Partial<PRAConfig> & { clearApiToken?: boolean };
          const clampRate = (val: unknown, fallback: number) => {
            if (val === undefined || val === null || val === "") return fallback;
            const n = Number(val);
            if (!Number.isFinite(n) || n < 0 || n > 100) {
              throw new Error("Tax and service charge rates must be between 0% and 100%.");
            }
            return n;
          };
          const nextAuthority =
            incoming.fiscalAuthority === "FBR_PAKISTAN" || incoming.fiscalAuthority === "PRA_PUNJAB"
              ? incoming.fiscalAuthority
              : resolveFiscalAuthority(txDb.praConfig);
          const nextMode =
            incoming.integrationMode === "SIMULATED" ||
            incoming.integrationMode === "CLOUD_API" ||
            incoming.integrationMode === "LOCAL_IMS"
              ? incoming.integrationMode
              : typeof incoming.praLiveMode === "boolean"
              ? incoming.praLiveMode
                ? "CLOUD_API"
                : "SIMULATED"
              : resolveFiscalMode(txDb.praConfig);

          const rawCloudUrl =
            incoming.imsEndpointUrl !== undefined
              ? String(incoming.imsEndpointUrl || "").trim()
              : txDb.praConfig.imsEndpointUrl;
          const nextCloudUrl = rawCloudUrl || defaultCloudEndpointForAuthority(nextAuthority);
          if (nextMode === "CLOUD_API" && !isSafePublicHttpsEndpoint(nextCloudUrl)) {
            throw new Error(
              "Cloud fiscal endpoint must be a public HTTPS URL (e.g. https://ims.pral.com.pk/ims/production/api/Live/PostData)."
            );
          }

          const rawLocalUrl =
            incoming.localImsUrl !== undefined
              ? String(incoming.localImsUrl || "").trim()
              : txDb.praConfig.localImsUrl || LOCAL_IMS_ENDPOINT;
          const nextLocalUrl = rawLocalUrl || LOCAL_IMS_ENDPOINT;
          if (
            nextLocalUrl &&
            !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s]*)?$/i.test(nextLocalUrl)
          ) {
            throw new Error(
              "Local IMS URL must point to localhost or 127.0.0.1 (e.g. http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel)."
            );
          }

          const rawPosFee =
            incoming.posServiceFeePkr !== undefined
              ? Number(incoming.posServiceFeePkr)
              : txDb.praConfig.posServiceFeePkr ?? 0;
          if (!Number.isFinite(rawPosFee) || rawPosFee < 0 || rawPosFee > 100) {
            throw new Error("POS service fee must be between 0 and 100 PKR.");
          }
          const nextPosFee = Math.round(rawPosFee);

          // Encrypt write-only apiToken at rest (AES-256-GCM); preserve existing when blank unless cleared.
          const nextApiToken = incoming.clearApiToken
            ? ""
            : typeof incoming.apiToken === "string" && incoming.apiToken.trim().length > 0
            ? encryptTenantSecret(incoming.apiToken.trim())
            : txDb.praConfig.apiToken
            ? encryptTenantSecret(txDb.praConfig.apiToken)
            : "";
          const { hasApiToken: _omitHas, clearApiToken: _omitClear, ...safeIncoming } = incoming;
          void _omitHas;
          void _omitClear;
          txDb.praConfig = {
            ...txDb.praConfig,
            ...safeIncoming,
            fiscalAuthority: nextAuthority,
            integrationMode: nextMode,
            praLiveMode: nextMode !== "SIMULATED",
            imsEndpointUrl: nextCloudUrl,
            localImsUrl: nextLocalUrl,
            posServiceFeePkr: nextPosFee,
            apiToken: nextApiToken,
            cashTaxRate: clampRate(incoming.cashTaxRate, txDb.praConfig.cashTaxRate),
            cardTaxRate: clampRate(incoming.cardTaxRate, txDb.praConfig.cardTaxRate),
            retailTaxRate: clampRate(incoming.retailTaxRate, txDb.praConfig.retailTaxRate),
            serviceChargePercent: clampRate(
              incoming.serviceChargePercent,
              txDb.praConfig.serviceChargePercent
            ),
          };
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "SETTINGS",
            action: "UPDATE",
            entityType: "PRAConfig",
            entityId: txDb.praConfig.posId || tenantId,
            summary: `Updated ${nextAuthority === "FBR_PAKISTAN" ? "FBR" : "PRA"} e-IMS settings (Mode: ${nextMode}, Cash GST: ${txDb.praConfig.cashTaxRate}%, Card GST: ${txDb.praConfig.cardTaxRate}%).`,
          });
          touchedSections.add("SETTINGS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.branding && typeof body.branding === "object") {
          const actor = await assertActorPermission(txDb, "settings:pra:manage");
          resolvedActor = actor;
          const update = body.branding as {
            displayName?: unknown;
            logoDataUrl?: unknown;
            themeColors?: unknown;
          };
          txDb.tenant = {
            ...txDb.tenant,
            branding: applyBrandingUpdate(txDb.tenant.branding, update),
          };
          const changed = [
            update.displayName !== undefined ? "business name" : "",
            update.logoDataUrl !== undefined ? (update.logoDataUrl ? "logo" : "logo removed") : "",
            update.themeColors !== undefined
              ? update.themeColors === null
                ? "theme colors reset"
                : "theme colors"
              : "",
          ].filter(Boolean);
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "SETTINGS",
            action: "UPDATE",
            entityType: "Branding",
            entityId: tenantId,
            summary: `Updated workspace branding (${changed.join(", ") || "no changes"}).`,
          });
          touchedSections.add("SETTINGS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.mongoConfig) {
          const actor = await assertActorPermission(txDb, "settings:pra:manage");
          resolvedActor = actor;
          // The database connection is platform infrastructure: it comes only from the
          // DATABASE_URL environment variable. Only the platform owner may re-check its status,
          // and no client can supply a URI (that allowed server-side requests to arbitrary hosts).
          if (!(await readPlatformSession())) {
            throw new Error(
              "RBAC Access Denied: database connection settings are managed by the StackLyra platform."
            );
          }
          const envUri = normalizePostgresUri(getEnvDatabaseConfig().uri);
          const pingResult = dbPing!;
          const nextDbConfig: MongoDBConfig = {
            ...txDb.mongoConfig,
            uri: envUri,
            dbName: pingResult.dbName,
            engine: "POSTGRES_DRIZZLE",
            lastStatus: `${pingResult.engine}: ${pingResult.message}`,
            enabled: pingResult.connected,
          };
          txDb.mongoConfig = nextDbConfig;
        }

        if (body.newProduct) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          InventoryService.upsertProduct(
            txDb,
            body.newProduct as Product,
            false,
            actor
          );
          touchedSections.add("PRODUCTS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.editProduct) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          InventoryService.upsertProduct(
            txDb,
            body.editProduct as Product,
            true,
            actor
          );
          touchedSections.add("PRODUCTS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.deleteProductId) {
          const actor = await assertActorPermission(txDb, "inventory:archive");
          resolvedActor = actor;
          InventoryService.archiveProductSoft(
            txDb,
            body.deleteProductId as string,
            actor
          );
          touchedSections.add("PRODUCTS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.updateProductImage) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          const { productId, imageUrl } = body.updateProductImage as {
            productId: string;
            imageUrl: string;
          };
          const safeUrl = assertSafeProductImageUrl(imageUrl) ?? "";
          txDb.products = txDb.products.map((p) =>
            p.id === productId ? { ...p, imageUrl: safeUrl } : p
          );
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "INVENTORY",
            action: "UPDATE",
            entityType: "Product",
            entityId: String(productId || ""),
            summary: safeUrl ? "Updated product photo." : "Removed product photo.",
          });
          touchedSections.add("PRODUCTS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        // Material Stock CRUD
        if (body.addStockItem) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          assertTenantFeature(txDb.tenant, "material_stock", "Material Stock Tracking");
          const item = body.addStockItem as StockLevelMonitorItem;
          const cleanItem: StockLevelMonitorItem = {
            id: item.id || `stk-${crypto.randomUUID()}`,
            name: String(item.name || "").trim(),
            sku:
              String(item.sku || "").trim() ||
              `MAT-${Date.now().toString().slice(-4)}`,
            currentQty: Math.max(0, Number(item.currentQty) || 0),
            reorderTarget: Math.max(1, Number(item.reorderTarget) || 10),
            unit: String(item.unit || "Units").trim() || "Units",
          };
          if (!cleanItem.name) throw new Error("Material name is required.");
          txDb.stockMonitor = [cleanItem, ...(txDb.stockMonitor || [])];
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "INVENTORY",
            action: "CREATE",
            entityType: "MaterialStock",
            entityId: cleanItem.id,
            summary: `Added material stock "${cleanItem.name}" (${cleanItem.currentQty} ${cleanItem.unit}).`,
          });
          touchedSections.add("SETTINGS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.editStockItem) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          const updated = body.editStockItem as StockLevelMonitorItem;
          txDb.stockMonitor = (txDb.stockMonitor || []).map((s) =>
            s.id === updated.id
              ? {
                  ...s,
                  name: String(updated.name || s.name).trim(),
                  sku: String(updated.sku || s.sku).trim(),
                  currentQty: Math.max(0, Number(updated.currentQty) || 0),
                  reorderTarget: Math.max(1, Number(updated.reorderTarget) || 1),
                  unit: String(updated.unit || s.unit).trim() || "Units",
                }
              : s
          );
          touchedSections.add("SETTINGS");
        }

        if (body.adjustStockQty) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          const { stockId, delta } = body.adjustStockQty as {
            stockId: string;
            delta: number;
          };
          txDb.stockMonitor = (txDb.stockMonitor || []).map((s) =>
            s.id === stockId
              ? {
                  ...s,
                  currentQty: Math.max(0, s.currentQty + Number(delta || 0)),
                }
              : s
          );
          touchedSections.add("SETTINGS");
        }

        if (body.deleteStockId) {
          const actor = await assertActorPermission(txDb, "inventory:archive");
          resolvedActor = actor;
          const stockId = String(body.deleteStockId);
          const existing = (txDb.stockMonitor || []).find(
            (s) => s.id === stockId
          );
          txDb.stockMonitor = (txDb.stockMonitor || []).filter(
            (s) => s.id !== stockId
          );
          if (existing) {
            appendAuditLog(txDb, {
              tenantId,
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              module: "INVENTORY",
              action: "SOFT_ARCHIVE",
              entityType: "MaterialStock",
              entityId: stockId,
              summary: `Removed material stock item "${existing.name}".`,
            });
            touchedSections.add("SETTINGS");
            touchedSections.add("IMMUTABLE_AUDIT_LOGS");
          }
        }

        // Dynamic Restaurant Tables & Servers CRUD
        if (body.addTable) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          const tableName = String(body.addTable).trim();
          if (!tableName) throw new Error("Table name cannot be empty.");
          const current = txDb.restaurantTables || [];
          if (!current.includes(tableName)) {
            txDb.restaurantTables = [...current, tableName];
          }
          touchedSections.add("SETTINGS");
        }

        if (body.removeTable) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          const target = String(body.removeTable).trim();
          txDb.restaurantTables = (txDb.restaurantTables || []).filter(
            (t) => t !== target
          );
          touchedSections.add("SETTINGS");
        }

        if (body.addServer) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          const serverName = String(body.addServer).trim();
          if (!serverName) throw new Error("Server name cannot be empty.");
          const current = txDb.servers || [];
          if (!current.includes(serverName)) {
            txDb.servers = [...current, serverName];
          }
          touchedSections.add("SETTINGS");
        }

        if (body.removeServer) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          const target = String(body.removeServer).trim();
          txDb.servers = (txDb.servers || []).filter((s) => s !== target);
          touchedSections.add("SETTINGS");
        }

        if (body.openShift) {
          const actor = await assertActorPermission(txDb, "pos:sale:create");
          resolvedActor = actor;
          assertTenantFeature(
            txDb.tenant,
            "shift_reconciliation",
            "Cashier Shift Reconciliation"
          );
          const alreadyOpen = (txDb.cashierShifts || []).some((s) => s.status === "OPEN");
          if (alreadyOpen) {
            throw new Error("A cashier shift is already open. Close the current shift before opening a new one.");
          }
          const floatPkr = Number(
            (body.openShift as { openingFloatPkr?: number }).openingFloatPkr ?? 0
          );
          if (!Number.isFinite(floatPkr) || floatPkr < 0) {
            throw new Error("Opening float must be a non-negative number.");
          }
          const floatMinor = toMinorUnits(floatPkr);
          const newShift: CashierShift = {
            id: `shift-${crypto.randomUUID()}`,
            tenantId,
            branchId: actor.branchId || DEFAULT_BRANCH_ID,
            openedAt: new Date().toISOString(),
            openedBy: `${actor.name} (${actor.role})`,
            openingFloatMinor: floatMinor,
            cashSalesMinor: 0,
            cardSalesMinor: 0,
            pettyCashPayoutsMinor: 0,
            expectedClosingCashMinor: floatMinor,
            status: "OPEN",
          };
          txDb.cashierShifts = [newShift, ...(txDb.cashierShifts || [])];
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "POS",
            action: "CREATE",
            entityType: "CashierShift",
            entityId: newShift.id,
            summary: `Opened register shift with PKR ${floatPkr.toLocaleString()} opening float.`,
          });
          touchedSections.add("CASHIER_SHIFTS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.reconcileShift) {
          const actor = await assertActorPermission(txDb, "pos:sale:create");
          resolvedActor = actor;
          assertTenantFeature(
            txDb.tenant,
            "shift_reconciliation",
            "Cashier Shift Reconciliation"
          );
          const { countedCashPkr, close } = body.reconcileShift as {
            countedCashPkr: number;
            close?: boolean;
          };
          const parsedCounted = Number(countedCashPkr);
          if (!Number.isFinite(parsedCounted) || parsedCounted < 0) {
            throw new Error("Counted cash must be a non-negative number.");
          }
          const openIdx = (txDb.cashierShifts || []).findIndex((s) => s.status === "OPEN");
          if (openIdx === -1) {
            throw new Error("No open cashier shift found to reconcile.");
          }
          const shift = txDb.cashierShifts[openIdx];
          const countedMinor = toMinorUnits(parsedCounted);
          const varianceMinor = countedMinor - shift.expectedClosingCashMinor;
          txDb.cashierShifts[openIdx] = {
            ...shift,
            countedClosingCashMinor: countedMinor,
            varianceMinor,
            ...(close ? { status: "CLOSED" as const, closedAt: new Date().toISOString() } : {}),
          };
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "POS",
            action: "UPDATE",
            entityType: "CashierShift",
            entityId: shift.id,
            summary: close
              ? `Closed cashier shift Z-report (Counted: PKR ${parsedCounted.toLocaleString()}, Variance: PKR ${(varianceMinor / 100).toLocaleString()}).`
              : `Reconciled cashier shift drawer (Counted: PKR ${parsedCounted.toLocaleString()}, Variance: PKR ${(varianceMinor / 100).toLocaleString()}).`,
          });
          touchedSections.add("CASHIER_SHIFTS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.approveTaskId) {
          const taskId = String(body.approveTaskId);
          const targetTask = (txDb.waitingTasks || []).find(
            (t) => t.id === taskId
          );
          if (!targetTask) {
            throw new Error("Task not found.");
          }
          const requiredPerm =
            targetTask.type === "OVERDUE_ALERT" ||
            targetTask.type === "PERIOD_CLOSE"
              ? "accounting:ledger:view"
              : "inventory:adjust";
          const actor = await assertActorPermission(txDb, requiredPerm);
          resolvedActor = actor;
          txDb.waitingTasks = (txDb.waitingTasks || []).map((t) =>
            t.id === taskId ? { ...t, status: "APPROVED" } : t
          );
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "SETTINGS",
            action: "UPDATE",
            entityType: "WaitingTask",
            entityId: taskId,
            summary: `Approved ${targetTask.referenceCode}: ${targetTask.title}.`,
          });
          touchedSections.add("SETTINGS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        if (body.reorderStockId) {
          const actor = await assertActorPermission(txDb, "inventory:adjust");
          resolvedActor = actor;
          const stockId = String(body.reorderStockId);
          const item = (txDb.stockMonitor || []).find((s) => s.id === stockId);
          if (!item) {
            throw new Error("Stock item not found.");
          }
          txDb.stockMonitor = (txDb.stockMonitor || []).map((s) =>
            s.id === stockId ? { ...s, currentQty: s.reorderTarget } : s
          );
          appendAuditLog(txDb, {
            tenantId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            module: "INVENTORY",
            action: "UPDATE",
            entityType: "StockMonitor",
            entityId: stockId,
            summary: `Restocked "${item.name}" to ${item.reorderTarget} ${item.unit}.`,
          });
          touchedSections.add("SETTINGS");
          touchedSections.add("IMMUTABLE_AUDIT_LOGS");
        }

        await storeIdempotencyRecord(ctx, idempotencyKey, scope, 200, { ok: true }, requestHash);
        return true;
      },
      Array.from(touchedSections),
      sessionTenantId
    );

    const actorForResponse =
      resolvedActor || (await tryResolveOptionalActor(db));
    return NextResponse.json(buildScopedStateResponse(db, actorForResponse), {
      headers: idempotencyResponseHeaders(replayed),
    });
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
      err instanceof Error ? err.message : "Failed to update state";
    const status = message.includes("Access Denied")
      ? 403
      : message.includes("Authentication required")
      ? 401
      : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
