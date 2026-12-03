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
      if (!Number.isFinite(rawQty) || rawQty < 1 || !Number.isInteger(rawQty)) {
        throw new Error(`Invalid quantity for item "${item.name || item.productId}": must be a positive whole number.`);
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
        taxRateSnapshot: authoritativeTaxMode === "EXEMPT" ? 0 : appliedRate,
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

    // Enforce customer credit limit before deducting stock or issuing invoice
    if (paymentMethod === "KHATA_CREDIT" && khataCustomer && khataCustomer.creditLimit > 0) {
      const currentBalMinor =
        khataCustomer.currentBalanceMinor !== undefined
          ? khataCustomer.currentBalanceMinor
          : toMinorUnits(khataCustomer.currentBalance);
      const limitMinor = toMinorUnits(khataCustomer.creditLimit);
      if (currentBalMinor + grandTotalMinor > limitMinor) {
        throw new Error(
          `Credit limit exceeded for "${khataCustomer.name}" (Limit: PKR ${khataCustomer.creditLimit.toLocaleString()}, Current balance + bill exceeds limit).`
        );
      }
    }

    // Validate & normalize payment tenders server-side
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
};
