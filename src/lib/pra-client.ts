import { Order, PRAConfig, PRASyncStatus } from "./types";

export interface PRAFiscalPayload {
  InvoiceNumber: string;
  POSID: string;
  USIN: string;
  DateTime: string;
  BuyerNTN: string;
  BuyerCNIC: string;
  BuyerName: string;
  BuyerPhoneNumber: string;
  TotalBillAmount: number;
  TotalQuantity: number;
  TotalSaleValue: number;
  TotalTaxCharged: number;
  Discount: number;
  FurtherTax: number;
  PaymentMode: number; // 1 = Cash, 2 = Card, 5 = Mixed/Split, 6 = Digital/QR
  RefUSIN: string | null;
  InvoiceType: number; // 1 = New, 3 = Credit Note
  Items: Array<{
    ItemCode: string;
    ItemName: string;
    Quantity: number;
    PCTCode: string;
    TaxRate: number;
    SaleValue: number;
    TotalAmount: number;
    TaxCharged: number;
    Discount: number;
    FurtherTax: number;
    InvoiceType: number;
    RefUSIN: string | null;
  }>;
}

/**
 * Formats an Order into the official Punjab Revenue Authority (PRA) e-IMS JSON schema,
 * allocating bill discounts proportionally across lines so item sums reconcile with header totals.
 */
export function buildPRAPayload(
  order: Omit<Order, "praInvoiceNumber" | "praQrPayload" | "praSyncStatus">,
  config: PRAConfig
): PRAFiscalPayload {
  const paymentModeMap: Record<string, number> = {
    CASH: 1,
    CARD: 2,
    JAZZCASH_EASYPAISA: 6,
    SPLIT: 5,
    KHATA_CREDIT: 1,
  };

  const totalQty = order.items.reduce((acc, i) => acc + i.quantity, 0);
  const grossSubtotal = order.items.reduce((acc, i) => acc + i.unitPrice * i.quantity, 0);
  const safeDiscount = Math.min(Math.max(0, order.discountAmount || 0), grossSubtotal);
  const defaultRate =
    order.paymentMethod === "CARD" || order.paymentMethod === "JAZZCASH_EASYPAISA"
      ? config.cardTaxRate
      : config.cashTaxRate;

  let remainingDiscount = Math.round(safeDiscount);
  const items = order.items.map((item, idx) => {
    const lineGross = item.unitPrice * item.quantity;
    const isLast = idx === order.items.length - 1;
    const lineDiscount =
      grossSubtotal > 0
        ? isLast
          ? Math.max(0, remainingDiscount)
          : Math.round((lineGross / grossSubtotal) * safeDiscount)
        : 0;
    remainingDiscount = Math.max(0, remainingDiscount - lineDiscount);

    const lineAfterDiscount = Math.max(0, lineGross - lineDiscount);
    const itemRate =
      item.taxMode === "EXEMPT"
        ? 0
        : typeof item.taxRateSnapshot === "number" && Number.isFinite(item.taxRateSnapshot)
        ? item.taxRateSnapshot
        : item.segment === "RETAIL" && Number.isFinite(config.retailTaxRate)
        ? config.retailTaxRate
        : defaultRate;

    const itemTax =
      item.taxMode === "EXEMPT"
        ? 0
        : item.taxMode === "INCLUSIVE"
        ? Math.round(lineAfterDiscount - lineAfterDiscount / (1 + itemRate / 100))
        : Math.round(lineAfterDiscount * (itemRate / 100));
    const saleValue =
      item.taxMode === "INCLUSIVE"
        ? lineAfterDiscount - itemTax
        : lineAfterDiscount;

    return {
      ItemCode: item.code,
      ItemName: `${item.name} (${item.variantName})`,
      Quantity: item.quantity,
      PCTCode: item.segment === "RESTAURANT" ? "9801.2000" : "2106.9090",
      TaxRate: itemRate,
      SaleValue: saleValue,
      TotalAmount: saleValue + itemTax,
      TaxCharged: itemTax,
      Discount: lineDiscount,
      FurtherTax: 0,
      InvoiceType: 1,
      RefUSIN: null,
    };
  });

  // Reconcile any 1-PKR per-line rounding drift against authoritative header TotalTaxCharged
  const targetTax = order.taxBreakdown.totalSalesTax;
  const computedTaxSum = items.reduce((sum, i) => sum + i.TaxCharged, 0);
  const taxDiff = targetTax - computedTaxSum;
  if (taxDiff !== 0) {
    const lastTaxable = [...items].reverse().find((i) => i.TaxRate > 0);
    if (lastTaxable) {
      lastTaxable.TaxCharged = Math.max(0, lastTaxable.TaxCharged + taxDiff);
      lastTaxable.TotalAmount = lastTaxable.SaleValue + lastTaxable.TaxCharged;
    }
  }

  return {
    InvoiceNumber: "",
    POSID: config.posId,
    USIN: order.usin,
    DateTime: order.createdAt.replace("T", " ").slice(0, 19),
    BuyerNTN: order.buyerNtnCnic || "",
    BuyerCNIC: "",
    BuyerName: order.customerName || "Walk-in Customer",
    BuyerPhoneNumber: order.customerPhone || "",
    TotalBillAmount: order.taxBreakdown.grandTotal,
    TotalQuantity: totalQty,
    TotalSaleValue: order.taxBreakdown.taxableAmount + order.taxBreakdown.exemptAmount,
    TotalTaxCharged: order.taxBreakdown.totalSalesTax,
    Discount: Math.round(safeDiscount),
    FurtherTax: 0,
    PaymentMode: paymentModeMap[order.paymentMethod] || 1,
    RefUSIN: null,
    InvoiceType: 1,
    Items: items,
  };
}

export interface PRAFiscalResult {
  praInvoiceNumber: string;
  praQrPayload: string;
  praSyncStatus: PRASyncStatus;
  responseCode: string;
}

/**
 * Generates a deterministic local PRA preview reference & QR payload.
 * Never claims live "SYNCED" / Code 100 without an actual PRA e-IMS HTTP response:
 * - When `praLiveMode` is false: marks `"SIMULATED"` (sandbox/preview mode).
 * - When `praLiveMode` is true: marks `"PENDING_OFFLINE"` until `dispatchPRAInvoice` succeeds.
 */
export function generatePRAInvoiceResponse(
  usin: string,
  config: PRAConfig,
  grandTotal: number,
  taxAmount: number
): PRAFiscalResult {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  const suffix = usin.replace(/\D/g, "").slice(-6).padStart(6, "0");
  const posPart = config.posId?.trim() || "UNASSIGNED";
  const praInvoiceNumber = config.praLiveMode
    ? `PENDING-${posPart}-${datePart}-${suffix}`
    : `SIM-${posPart}-${datePart}-${suffix}`;
  const praQrPayload = `https://e.pra.punjab.gov.pk/verify?inv=${encodeURIComponent(praInvoiceNumber)}&ntn=${encodeURIComponent(config.ntn || "")}&amt=${grandTotal}&tax=${taxAmount}`;

  return {
    praInvoiceNumber,
    praQrPayload,
    praSyncStatus: config.praLiveMode ? "PENDING_OFFLINE" : "SIMULATED",
    responseCode: config.praLiveMode ? "PENDING_LIVE_DISPATCH" : "SIMULATED",
  };
}

/**
 * Dispatches an invoice to the live PRA e-IMS HTTPS endpoint when `praLiveMode` is enabled.
 * Falls back cleanly to `"PENDING_OFFLINE"` on network/HTTP failures so POS never loses a sale.
 */
export async function dispatchPRAInvoice(
  payload: PRAFiscalPayload,
  config: PRAConfig
): Promise<PRAFiscalResult> {
  const fallback = generatePRAInvoiceResponse(
    payload.USIN,
    config,
    payload.TotalBillAmount,
    payload.TotalTaxCharged
  );
  if (!config.praLiveMode) {
    return fallback;
  }
  const endpoint = config.imsEndpointUrl?.trim() || "";
  if (!/^https:\/\/[^\s]+$/i.test(endpoint)) {
    return { ...fallback, praSyncStatus: "FAILED", responseCode: "INVALID_ENDPOINT" };
  }
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.apiToken ? { Authorization: `Bearer ${config.apiToken}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000),
    });
    const data = (await res.json().catch(() => null)) as {
      InvoiceNumber?: string;
      Code?: string | number;
    } | null;
    if (res.ok && data?.InvoiceNumber && String(data.Code || "100") === "100") {
      const praInvoiceNumber = String(data.InvoiceNumber).trim();
      return {
        praInvoiceNumber,
        praQrPayload: `https://e.pra.punjab.gov.pk/verify?inv=${encodeURIComponent(praInvoiceNumber)}&ntn=${encodeURIComponent(config.ntn || "")}&amt=${payload.TotalBillAmount}&tax=${payload.TotalTaxCharged}`,
        praSyncStatus: "SYNCED",
        responseCode: String(data.Code || "100"),
      };
    }
    return {
      ...fallback,
      praSyncStatus: "FAILED",
      responseCode: `HTTP_${res.status}`,
    };
  } catch {
    return {
      ...fallback,
      praSyncStatus: "PENDING_OFFLINE",
      responseCode: "NETWORK_UNREACHABLE",
    };
  }
}
