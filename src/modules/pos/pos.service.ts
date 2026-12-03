import crypto from "node:crypto";
import { appendAuditLog, DEFAULT_BRANCH_ID } from "@/core/audit";
import { hasGranularPermission } from "@/core/auth";
import { nextSequentialNumber } from "@/core/db";
import { assertBalancedJournal, toMinorUnits } from "@/core/money";
import { assertTenantFeature } from "@/core/saas/entitlements";
import { DatabaseSchema } from "@/lib/db";
import {
  buildFiscalQrPayload,
  buildPRAPayload,
  generatePRAInvoiceResponse,
  resolveFiscalMode,
} from "@/lib/pra-client";
import { calculateSalesTax } from "@/lib/tax-calculator";
import { CartItem, DoubleEntryLine, Order, PaymentMethod, UserProfile } from "@/lib/types";
import { AccountingService } from "../accounting/accounting.service";
import { InventoryService } from "../inventory/inventory.service";

export const POSService = {
  /**
   * Executes a complete POS Sale inside a Tenant-Scoped ACID Transaction:
   * 1. Enforces SaaS Plan status (`assertTenantFeature("pos_terminal")`) & OPEN Fiscal Period
   * 2. Enforces `pos:discount:override` RBAC for discounts & resolves authoritative catalog prices
   * 3. Generates tenant-isolated sequential Invoice Number & USIN (`DocumentCounters`)
   * 4. Atomically deducts retail stock (`InventoryService.deductStockAtomic`)
   * 5. Computes authoritative server-side tax breakdown & snapshots historical unitCost/taxRate
   * 6. Verifies Double-Entry Accounting balance (`Sum Debits === Sum Credits`)
   * 7. Updates Customer Khata Ledger (if Credit Sale) & Cashier Shift register totals
   * 8. Logs an immutable tenant-scoped AuditLog entry
   */
  completeSaleTransaction(
    txDb: DatabaseSchema,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: any,
    actor: UserProfile
  ) {
    assertTenantFeature(txDb.tenant, "pos_terminal", "POS Terminal Checkout");

    const rawItems = Array.isArray(body.items) ? (body.items as CartItem[]) : [];
    if (rawItems.length === 0) {
      throw new Error("POS order must include at least one item.");
    }

    const requestedDiscount = Math.max(0, Number(body.discountAmount) || 0);
    if (
      requestedDiscount > 0 &&
      !hasGranularPermission(actor.role, "pos:discount:override")
    ) {
      throw new Error(
        `RBAC Access Denied: "${actor.role}" lacks "pos:discount:override" permission to apply bill discounts.`
      );
    }

    const createdAt = new Date().toISOString();
    AccountingService.assertFiscalPeriodOpen(txDb, createdAt);

    const tenantId = txDb.tenant.id;
    const invoicePrefix = txDb.tenant.invoicePrefix || "SL";
    const year = new Date().getFullYear();
    const invoiceNumber = nextSequentialNumber(
      txDb,
      "INVOICE",
      invoicePrefix,
      year
    );
    const usin = nextSequentialNumber(txDb, "USIN", "USIN", year);

    const paymentMethod = (body.paymentMethod || "CASH") as PaymentMethod;
    const validPaymentMethods: PaymentMethod[] = [
      "CASH",
      "CARD",
      "JAZZCASH_EASYPAISA",
      "SPLIT",
      "KHATA_CREDIT",
    ];
    if (!validPaymentMethods.includes(paymentMethod)) {
      throw new Error(`Invalid payment method "${String(paymentMethod)}".`);
    }

    let khataCustomer = null;
    if (paymentMethod === "KHATA_CREDIT") {
      assertTenantFeature(
        txDb.tenant,
        "khata_ledger",
        "Customer Khata Credit Billing"
      );
      const khataId = typeof body.khataAccountId === "string" ? body.khataAccountId.trim() : "";
      if (!khataId) {
        throw new Error("Select a customer Khata account to complete a credit sale.");
      }
      khataCustomer = txDb.parties.find(
        (p) => p.id === khataId && p.tenantId === tenantId && !p.isArchived
      );
      if (!khataCustomer) {
        throw new Error("Customer Khata account not found or archived.");
      }
      if (khataCustomer.type !== "CUSTOMER") {
        throw new Error("Khata credit sales can only be billed to a CUSTOMER account.");
      }
    }

    const rawSplitRatio =
      typeof body.splitCashRatio === "number" && Number.isFinite(body.splitCashRatio)
        ? Math.min(1, Math.max(0, body.splitCashRatio))
        : 0.5;

    // Resolve authoritative prices & taxMode strictly from tenant catalog (never trust client unitPrice/taxMode)
    const appliedRate =
      paymentMethod === "CARD" || paymentMethod === "JAZZCASH_EASYPAISA"
        ? txDb.praConfig.cardTaxRate
        : paymentMethod === "SPLIT"
        ? Number(
            (
              txDb.praConfig.cashTaxRate * rawSplitRatio +
              txDb.praConfig.cardTaxRate * (1 - rawSplitRatio)
            ).toFixed(2)
          )
        : txDb.praConfig.cashTaxRate;

    const snapshottedItems: CartItem[] = rawItems.map((item) => {
      const rawQty = Number(item.quantity);
      if (!Number.isFinite(rawQty) || rawQty < 1 || rawQty > 10_000 || !Number.isInteger(rawQty)) {
        throw new Error(`Invalid quantity for item "${item.name || item.productId}": must be a whole number between 1 and 10,000.`);
      }
      const catalogProd = txDb.products.find(
        (p) => p.id === item.productId && p.tenantId === tenantId && !p.isArchived
      );
      if (!catalogProd) {
        throw new Error(`Product "${item.name || item.productId}" is unavailable or archived.`);
      }
      const catalogVar = catalogProd.variants.find((v) => v.id === item.variantId);
      if (!catalogVar) {
        throw new Error(
          `Selected size/variant for "${catalogProd.name}" is no longer valid. Refresh the catalog and retry.`
        );
      }
      const authoritativePrice = catalogVar.price;
      const authoritativeTaxMode = catalogProd.taxMode;
      // P1-16: Retail items snapshot retailTaxRate (matching tax-calculator.ts), not restaurant cash/card rate.
      const itemTaxRate =
        authoritativeTaxMode === "EXEMPT"
          ? 0
          : catalogProd.segment === "RETAIL" && Number.isFinite(txDb.praConfig.retailTaxRate)
          ? txDb.praConfig.retailTaxRate
          : appliedRate;

      return {
        ...item,
        code: catalogProd.code,
        name: catalogProd.name,
        nameUrdu: catalogProd.nameUrdu,
        segment: catalogProd.segment,
        kitchenStation: catalogProd.kitchenStation,
        variantName: catalogVar.name,
        quantity: rawQty,
        unitPrice: authoritativePrice,
        taxMode: authoritativeTaxMode,
        unitCostSnapshot:
          catalogVar.costPrice ?? Math.round(authoritativePrice * 0.6),
        taxRateSnapshot: itemTaxRate,
      };
    });

    // Recompute authoritative server-side tax breakdown (never trust client grandTotal)
    const serverTaxBreakdown = calculateSalesTax(
      snapshottedItems,
      paymentMethod,
      requestedDiscount,
      txDb.praConfig,
      Boolean(body.serviceCharge && Number(body.serviceCharge) > 0),
      rawSplitRatio
    );

    const grandTotal = serverTaxBreakdown.grandTotal;
    const grandTotalMinor = toMinorUnits(grandTotal);

    // P1-18: Enforce customer credit limit strictly (creditLimit === 0 means NO credit allowed, not unlimited).
    if (paymentMethod === "KHATA_CREDIT" && khataCustomer) {
      const limitPkr = Number(khataCustomer.creditLimit) || 0;
      if (limitPkr <= 0) {
        throw new Error(
          `Credit disabled for "${khataCustomer.name}": credit limit is PKR 0. Raise their credit limit in Ledger to allow Khata billing.`
        );
      }
      const currentBalMinor =
        khataCustomer.currentBalanceMinor !== undefined
          ? khataCustomer.currentBalanceMinor
          : toMinorUnits(khataCustomer.currentBalance);
      const limitMinor = toMinorUnits(limitPkr);
      if (currentBalMinor + grandTotalMinor > limitMinor) {
        throw new Error(
          `Credit limit exceeded for "${khataCustomer.name}" (Limit: PKR ${limitPkr.toLocaleString()}, Current balance + bill exceeds limit).`
        );
      }
    }

    // Validate & normalize payment tenders server-side (P1-8: bound cashPaid to prevent overflow/zero-net drift)
    let authoritativeCashPaid = 0;
    let authoritativeCardPaid = 0;
    let authoritativeChangeReturned = 0;
    if (paymentMethod === "CASH") {
      const rawCash = body.cashPaid === undefined || body.cashPaid === null ? grandTotal : Number(body.cashPaid);
      if (!Number.isFinite(rawCash) || rawCash < grandTotal) {
        throw new Error(
          `Insufficient cash tendered: received PKR ${Number.isFinite(rawCash) ? rawCash : 0}, total is PKR ${grandTotal}.`
        );
      }
      if (rawCash > grandTotal + 10_000_000) {
        throw new Error("Cash tendered exceeds maximum allowed tender limit.");
      }
      authoritativeCashPaid = rawCash;
      authoritativeChangeReturned = Math.max(0, Number((rawCash - grandTotal).toFixed(2)));
    } else if (paymentMethod === "CARD" || paymentMethod === "JAZZCASH_EASYPAISA") {
      authoritativeCardPaid = grandTotal;
    } else if (paymentMethod === "SPLIT") {
      authoritativeCashPaid = Math.round(grandTotal * rawSplitRatio);
      authoritativeCardPaid = grandTotal - authoritativeCashPaid;
    }

    // Atomic Inventory Deduction
    InventoryService.deductStockAtomic(txDb, snapshottedItems, actor);

    const draftOrder: Omit<
      Order,
      "praInvoiceNumber" | "praQrPayload" | "praSyncStatus"
    > = {
      id: `ord-${crypto.randomUUID()}`,
      tenantId,
      branchId: actor.branchId || DEFAULT_BRANCH_ID,
      idempotencyKey: body.idempotencyKey,
      invoiceNumber,
      usin,
      createdAt,
      orderType: body.orderType,
      tableNumber: body.tableNumber,
      waiterName: body.waiterName,
      customerName: khataCustomer?.name || body.customerName || "Walk-in Customer",
      customerPhone: body.customerPhone || "",
      buyerNtnCnic: body.buyerNtnCnic || "",
      khataAccountId: khataCustomer?.id,
      items: snapshottedItems,
      discountAmount: serverTaxBreakdown.discountAmount,
      serviceCharge: serverTaxBreakdown.serviceCharge,
      paymentMethod,
      cashPaid: authoritativeCashPaid,
      cardPaid: authoritativeCardPaid,
      changeReturned: authoritativeChangeReturned,
      taxBreakdown: {
        ...serverTaxBreakdown,
        grandTotalMinor,
      },
      cashierName: `${actor.name} (${actor.role})`,
    };

    // Verify Double-Entry Accounting Balance for the Sale (Revenue + Tax + Retail COGS)
    const taxMinor = toMinorUnits(draftOrder.taxBreakdown.totalSalesTax);
    const netRevenueMinor = grandTotalMinor - taxMinor;
    const retailCogsMinor = snapshottedItems
      .filter((i) => i.segment === "RETAIL")
      .reduce(
        (sum, i) => sum + toMinorUnits((i.unitCostSnapshot || 0) * i.quantity),
        0
      );

    const saleJournalLines: DoubleEntryLine[] = [
      {
        accountCode:
          draftOrder.paymentMethod === "KHATA_CREDIT" && khataCustomer
            ? `PARTY:${khataCustomer.id}`
            : "1010-CASH-CARD-DRAWER",
        accountName:
          draftOrder.paymentMethod === "KHATA_CREDIT" && khataCustomer
            ? khataCustomer.name
            : "POS Settlement Asset",
        debitMinor: grandTotalMinor,
        creditMinor: 0,
      },
      {
        accountCode: "4010-SALES-REVENUE",
        accountName: "Restaurant & Retail Sales Revenue",
        debitMinor: 0,
        creditMinor: netRevenueMinor,
      },
      ...(taxMinor > 0
        ? [
            {
              accountCode: "2210-PRA-GST-PAYABLE",
              accountName: "Punjab Revenue Authority GST Payable",
              debitMinor: 0,
              creditMinor: taxMinor,
            },
          ]
        : []),
      ...(retailCogsMinor > 0
        ? [
            {
              accountCode: "5010-COGS",
              accountName: "Cost of Goods Sold (Retail)",
              debitMinor: retailCogsMinor,
              creditMinor: 0,
            },
            {
              accountCode: "1300-INVENTORY",
              accountName: "Merchandise Inventory",
              debitMinor: 0,
              creditMinor: retailCogsMinor,
            },
          ]
        : []),
    ];
    assertBalancedJournal(saleJournalLines);

    const praPayload = buildPRAPayload(draftOrder, txDb.praConfig);
    let fiscalResult = generatePRAInvoiceResponse(
      usin,
      txDb.praConfig,
      draftOrder.taxBreakdown.grandTotal,
      draftOrder.taxBreakdown.totalSalesTax
    );

    // If a native Windows POS client already fiscalized via local IMS.exe (localhost:8524)
    // before syncing the order, accept the verified invoice number when LOCAL_IMS mode is active.
    const localPra = body.localPraResult as
      | { invoiceNumber?: unknown; responseCode?: unknown }
      | undefined;
    if (
      resolveFiscalMode(txDb.praConfig) === "LOCAL_IMS" &&
      localPra &&
      typeof localPra.invoiceNumber === "string"
    ) {
      const cleanLocalInv = localPra.invoiceNumber.trim();
      if (
        /^[\x21-\x7E]{4,64}$/.test(cleanLocalInv) &&
        !cleanLocalInv.startsWith("SIM-") &&
        !cleanLocalInv.startsWith("PENDING-")
      ) {
        fiscalResult = {
          praInvoiceNumber: cleanLocalInv,
          praQrPayload: buildFiscalQrPayload(
            cleanLocalInv,
            true,
            txDb.praConfig,
            draftOrder.taxBreakdown.grandTotal,
            draftOrder.taxBreakdown.totalSalesTax
          ),
          praSyncStatus: "SYNCED",
          responseCode:
            typeof localPra.responseCode === "string" && localPra.responseCode.trim()
              ? localPra.responseCode.trim().slice(0, 32)
              : "100",
        };
      }
    }

    const newOrder: Order = {
      ...draftOrder,
      praInvoiceNumber: fiscalResult.praInvoiceNumber,
      praQrPayload: fiscalResult.praQrPayload,
      praSyncStatus: fiscalResult.praSyncStatus,
      praResponseCode: fiscalResult.responseCode,
      journalLines: saleJournalLines,
    };

    if (draftOrder.paymentMethod === "KHATA_CREDIT" && draftOrder.khataAccountId) {
      AccountingService.postVoucher(
        txDb,
        {
          partyId: draftOrder.khataAccountId,
          debitPkr: draftOrder.taxBreakdown.grandTotal,
          creditPkr: 0,
          description: `POS Credit Bill ${invoiceNumber} (${draftOrder.orderType}) — ${draftOrder.items.length} items`,
          paymentMode: "CREDIT_INVOICE",
          customVoucherNo: invoiceNumber,
          relatedOrderId: newOrder.id,
          customJournalLines: saleJournalLines,
        },
        actor
      );
    } else if (grandTotalMinor > 0) {
      // Persist balanced POS cash/card/split GL journal entry to the immutable ledger
      txDb.ledger = [
        {
          id: `led-${crypto.randomUUID()}`,
          tenantId,
          branchId: actor.branchId || DEFAULT_BRANCH_ID,
          createdAt,
          partyId: "GL-POS-SALES",
          partyName: "POS Sales Register",
          partyType: "CUSTOMER",
          voucherNo: invoiceNumber,
          description: `POS Sale ${invoiceNumber} (${draftOrder.paymentMethod}) — ${draftOrder.items.length} item(s)`,
          paymentMode:
            draftOrder.paymentMethod === "CARD" ||
            draftOrder.paymentMethod === "JAZZCASH_EASYPAISA"
              ? "BANK_TRANSFER"
              : "CASH",
          debit: draftOrder.taxBreakdown.grandTotal,
          credit: 0,
          balanceAfter: 0,
          debitMinor: grandTotalMinor,
          creditMinor: 0,
          balanceAfterMinor: 0,
          journalLines: saleJournalLines,
          relatedOrderId: newOrder.id,
          isImmutable: true,
        },
        ...(txDb.ledger || []),
      ];
    }

    if (txDb.cashierShifts && txDb.cashierShifts.length > 0) {
      const actorBranch = actor.branchId || DEFAULT_BRANCH_ID;
      const openShiftIdx = txDb.cashierShifts.findIndex(
        (s) => s.status === "OPEN" && (!s.branchId || s.branchId === actorBranch)
      );
      if (openShiftIdx !== -1) {
        const netCashCollectedMinor = toMinorUnits(
          Math.max(0, draftOrder.cashPaid - draftOrder.changeReturned)
        );
        const cardCollectedMinor = toMinorUnits(draftOrder.cardPaid);
        const currentShift = txDb.cashierShifts[openShiftIdx];

        txDb.cashierShifts[openShiftIdx] = {
          ...currentShift,
          cashSalesMinor: currentShift.cashSalesMinor + netCashCollectedMinor,
          cardSalesMinor: currentShift.cardSalesMinor + cardCollectedMinor,
          expectedClosingCashMinor:
            currentShift.openingFloatMinor +
            currentShift.cashSalesMinor +
            netCashCollectedMinor -
            currentShift.pettyCashPayoutsMinor,
        };
      }
    }

    txDb.orders = [newOrder, ...txDb.orders];

    appendAuditLog(txDb, {
      tenantId,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      module: "POS",
      action: "CREATE",
      entityType: "Order",
      entityId: newOrder.id,
      summary: `Fiscalized POS Invoice ${invoiceNumber} (PRA: ${newOrder.praInvoiceNumber}) for PKR ${newOrder.taxBreakdown.grandTotal.toLocaleString()}.`,
    });

    return { order: newOrder, praPayload };
  },

  /**
   * P0-3: Voids / refunds a previously completed POS order inside a tenant-locked ACID transaction:
   * 1. Enforces `pos:sale:void` RBAC, active subscription, and OPEN fiscal periods
   * 2. Rejects already-voided orders (no double refund)
   * 3. Restores retail product & variant stock atomically
   * 4. Posts a balanced reversing journal mirroring every original GL line (and credits Khata if credit sale)
   * 5. Adjusts active OPEN cashier shift cash/card totals
   * 6. Builds an official PRA/FBR Credit Note payload (`InvoiceType: 3`, `RefUSIN`)
   * 7. Appends an immutable `REVERSE_VOID` audit entry
   */
  voidSaleTransaction(
    txDb: DatabaseSchema,
    originalOrder: Order,
    reason: string,
    actor: UserProfile
  ) {
    assertTenantFeature(txDb.tenant, "pos_terminal", "POS Void / Refund");
    if (!hasGranularPermission(actor.role, "pos:sale:void")) {
      throw new Error(
        `RBAC Access Denied: "${actor.role}" lacks "pos:sale:void" permission to void or refund sales.`
      );
    }
    if (originalOrder.isVoided) {
      throw new Error(
        `Order ${originalOrder.invoiceNumber} is already voided${
          originalOrder.voidCreditNoteNumber ? ` (${originalOrder.voidCreditNoteNumber})` : ""
        }.`
      );
    }

    const voidedAt = new Date().toISOString();
    AccountingService.assertFiscalPeriodOpen(txDb, originalOrder.createdAt);
    AccountingService.assertFiscalPeriodOpen(txDb, voidedAt);

    const tenantId = txDb.tenant.id;
    const cleanReason =
      String(reason || "").trim().slice(0, 240) || "Voided / refunded by manager";
    const year = new Date().getFullYear();
    const creditNoteNumber = nextSequentialNumber(txDb, "REVERSAL", "CN", year);

    // 1. Restore retail stock atomically (both product-level and per-variant stockQty)
    for (const item of originalOrder.items) {
      if (item.segment !== "RETAIL") continue;
      const pIdx = txDb.products.findIndex(
        (p) => p.id === item.productId && p.tenantId === tenantId
      );
      if (pIdx === -1) continue;
      const prod = txDb.products[pIdx];
      const nextVariants = prod.variants.map((v) =>
        v.id === item.variantId
          ? {
              ...v,
              stockQty:
                typeof v.stockQty === "number"
                  ? v.stockQty + item.quantity
                  : prod.variants.length === 1
                  ? prod.stockQty + item.quantity
                  : item.quantity,
            }
          : v
      );
      txDb.products[pIdx] = {
        ...prod,
        stockQty: prod.stockQty + item.quantity,
        variants: nextVariants,
      };
    }

    // 2. Build balanced mirrored GL reversal lines
    const grandTotalMinor =
      originalOrder.taxBreakdown.grandTotalMinor !== undefined
        ? originalOrder.taxBreakdown.grandTotalMinor
        : toMinorUnits(originalOrder.taxBreakdown.grandTotal);
    const taxMinor = toMinorUnits(originalOrder.taxBreakdown.totalSalesTax);
    const netRevenueMinor = Math.max(0, grandTotalMinor - taxMinor);

    const sourceLines: DoubleEntryLine[] =
      Array.isArray(originalOrder.journalLines) && originalOrder.journalLines.length > 0
        ? originalOrder.journalLines
        : [
            {
              accountCode:
                originalOrder.paymentMethod === "KHATA_CREDIT" && originalOrder.khataAccountId
                  ? `PARTY:${originalOrder.khataAccountId}`
                  : "1010-CASH-CARD-DRAWER",
              accountName:
                originalOrder.paymentMethod === "KHATA_CREDIT"
                  ? originalOrder.customerName || "Customer Khata"
                  : "POS Settlement Asset",
              debitMinor: grandTotalMinor,
              creditMinor: 0,
            },
            {
              accountCode: "4010-SALES-REVENUE",
              accountName: "Restaurant & Retail Sales Revenue",
              debitMinor: 0,
              creditMinor: netRevenueMinor,
            },
            ...(taxMinor > 0
              ? [
                  {
                    accountCode: "2210-PRA-GST-PAYABLE",
                    accountName: "Punjab Revenue Authority GST Payable",
                    debitMinor: 0,
                    creditMinor: taxMinor,
                  },
                ]
              : []),
          ];

    const mirroredLines: DoubleEntryLine[] = sourceLines.map((line) => ({
      accountCode: line.accountCode,
      accountName: line.accountName,
      debitMinor: line.creditMinor,
      creditMinor: line.debitMinor,
    }));
    assertBalancedJournal(mirroredLines);

    // 3. Post reversing voucher (Khata credit sale vs Cash/Card POS GL)
    if (
      originalOrder.paymentMethod === "KHATA_CREDIT" &&
      originalOrder.khataAccountId &&
      grandTotalMinor > 0
    ) {
      AccountingService.postVoucher(
        txDb,
        {
          partyId: originalOrder.khataAccountId,
          debitPkr: 0,
          creditPkr: originalOrder.taxBreakdown.grandTotal,
          description: `VOID / REFUND ${creditNoteNumber} of POS Credit Bill ${originalOrder.invoiceNumber} (${cleanReason})`,
          paymentMode: "REVERSAL_NOTE",
          customVoucherNo: creditNoteNumber,
          relatedOrderId: originalOrder.id,
          customJournalLines: mirroredLines,
        },
        actor
      );
    } else if (grandTotalMinor > 0) {
      txDb.ledger = [
        {
          id: `led-${crypto.randomUUID()}`,
          tenantId,
          branchId: actor.branchId || DEFAULT_BRANCH_ID,
          createdAt: voidedAt,
          partyId: "GL-POS-SALES",
          partyName: "POS Sales Register",
          partyType: "CUSTOMER",
          voucherNo: creditNoteNumber,
          description: `VOID / REFUND ${creditNoteNumber} of POS Sale ${originalOrder.invoiceNumber} (${cleanReason})`,
          paymentMode: "REVERSAL_NOTE",
          debit: 0,
          credit: originalOrder.taxBreakdown.grandTotal,
          balanceAfter: 0,
          debitMinor: 0,
          creditMinor: grandTotalMinor,
          balanceAfterMinor: 0,
          journalLines: mirroredLines,
          relatedOrderId: originalOrder.id,
          isReversal: true,
          isImmutable: true,
        },
        ...(txDb.ledger || []),
      ];
    }

    // 4. Deduct refunded cash/card amounts from active OPEN shift if present
    if (txDb.cashierShifts && txDb.cashierShifts.length > 0) {
      const actorBranch = actor.branchId || DEFAULT_BRANCH_ID;
      const openShiftIdx = txDb.cashierShifts.findIndex(
        (s) => s.status === "OPEN" && (!s.branchId || s.branchId === actorBranch)
      );
      if (openShiftIdx !== -1) {
        const netCashCollectedMinor = toMinorUnits(
          Math.max(0, originalOrder.cashPaid - originalOrder.changeReturned)
        );
        const cardCollectedMinor = toMinorUnits(originalOrder.cardPaid);
        const currentShift = txDb.cashierShifts[openShiftIdx];
        const nextCashSales = Math.max(0, currentShift.cashSalesMinor - netCashCollectedMinor);
        const nextCardSales = Math.max(0, currentShift.cardSalesMinor - cardCollectedMinor);
        txDb.cashierShifts[openShiftIdx] = {
          ...currentShift,
          cashSalesMinor: nextCashSales,
          cardSalesMinor: nextCardSales,
          expectedClosingCashMinor:
            currentShift.openingFloatMinor +
            nextCashSales -
            currentShift.pettyCashPayoutsMinor,
        };
      }
    }

    // 5. Stamp in-memory copy & generate PRA/FBR Credit Note (InvoiceType: 3) payload
    const voidedOrder: Order = {
      ...originalOrder,
      isVoided: true,
      voidedAt,
      voidedBy: `${actor.name} (${actor.role})`,
      voidReason: cleanReason,
      voidCreditNoteNumber: creditNoteNumber,
    };
    txDb.orders = txDb.orders.map((o) => (o.id === originalOrder.id ? voidedOrder : o));

    const creditNotePraPayload = buildPRAPayload(originalOrder, txDb.praConfig, {
      invoiceType: 3,
      refUsin: originalOrder.usin,
    });

    appendAuditLog(txDb, {
      tenantId,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      module: "POS",
      action: "REVERSE_VOID",
      entityType: "Order",
      entityId: originalOrder.id,
      summary: `Voided/refunded POS Invoice ${originalOrder.invoiceNumber} with Credit Note ${creditNoteNumber} (PKR ${originalOrder.taxBreakdown.grandTotal.toLocaleString()}): ${cleanReason}.`,
    });

    return { voidedOrder, creditNoteNumber, creditNotePraPayload };
  },
};
