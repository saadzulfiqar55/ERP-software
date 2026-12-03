import {
  FiscalAuthority,
  FiscalIntegrationMode,
  Order,
  PRAConfig,
  PRASyncStatus,
} from "./types";

/** Official production & local endpoints verified against PRA / FBR IMS fiscal software. */
export const PRA_CLOUD_ENDPOINT =
  "https://ims.pral.com.pk/ims/production/api/Live/PostData";
export const FBR_CLOUD_ENDPOINT =
  "https://gw.fbr.gov.pk/imsp/v1/api/Live/PostData";
export const LOCAL_IMS_ENDPOINT =
  "http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel";

export interface PRAFiscalPayload {
  InvoiceNumber: string;
  /** Official Int32 POSID assigned by PRA/PRAL or FBR (matches IMS.Core.Invoice). */
  POSID: number;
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
  InvoiceType: number; // 1 = New Sale, 3 = Credit Note / Return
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

export function resolveFiscalAuthority(config: PRAConfig): FiscalAuthority {
  return config.fiscalAuthority === "FBR_PAKISTAN" ? "FBR_PAKISTAN" : "PRA_PUNJAB";
}

export function resolveFiscalMode(config: PRAConfig): FiscalIntegrationMode {
  if (
    config.integrationMode === "SIMULATED" ||
    config.integrationMode === "CLOUD_API" ||
    config.integrationMode === "LOCAL_IMS"
  ) {
    return config.integrationMode;
  }
  return config.praLiveMode ? "CLOUD_API" : "SIMULATED";
}

export function defaultCloudEndpointForAuthority(authority: FiscalAuthority): string {
  return authority === "FBR_PAKISTAN" ? FBR_CLOUD_ENDPOINT : PRA_CLOUD_ENDPOINT;
}

export function resolveCloudEndpoint(config: PRAConfig): string {
  const custom = config.imsEndpointUrl?.trim();
  if (custom) return custom;
  return defaultCloudEndpointForAuthority(resolveFiscalAuthority(config));
}

export function resolveLocalImsEndpoint(config: PRAConfig): string {
  return config.localImsUrl?.trim() || LOCAL_IMS_ENDPOINT;
}

export function parsePosId(posId: string | number | undefined | null): number {
  if (typeof posId === "number" && Number.isInteger(posId) && posId > 0) {
    return posId;
  }
  const digits = String(posId ?? "").replace(/\D/g, "");
  if (!digits) return 0;
  const parsed = Number.parseInt(digits, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Formats an Order into the official PRA Punjab / FBR Pakistan e-IMS JSON schema
 * (`IMS.Core.Invoice` + `IMS.Core.InvoiceItems`), allocating bill discounts proportionally
 * across lines so item sums reconcile strictly with header totals.
 */
export function buildPRAPayload(
  order: Omit<Order, "praInvoiceNumber" | "praQrPayload" | "praSyncStatus">,
  config: PRAConfig,
  options?: { invoiceType?: 1 | 3; refUsin?: string | null }
): PRAFiscalPayload {
  const paymentModeMap: Record<string, number> = {
    CASH: 1,
    CARD: 2,
    JAZZCASH_EASYPAISA: 6,
    SPLIT: 5,
    KHATA_CREDIT: 1,
  };

  const invoiceType = options?.invoiceType === 3 ? 3 : 1;
  const refUsin = invoiceType === 3 ? options?.refUsin || order.usin : null;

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
      InvoiceType: invoiceType,
      RefUSIN: refUsin,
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
    POSID: parsePosId(config.posId),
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
    RefUSIN: refUsin,
    InvoiceType: invoiceType,
    Items: items,
  };
}

export interface PRAFiscalResult {
  praInvoiceNumber: string;
  praQrPayload: string;
  praSyncStatus: PRASyncStatus;
  responseCode: string;
  errorMessage?: string;
}

/**
 * Official PRA Sahulat / FBR TaxAsaan QR scanners verify the raw fiscal InvoiceNumber
 * directly when synced. For non-synced orders, never fabricate a live verification QR.
 */
export function buildFiscalQrPayload(
  praInvoiceNumber: string,
  synced: boolean,
  config: PRAConfig,
  grandTotal: number,
  taxAmount: number
): string {
  const cleanInv = (praInvoiceNumber || "").trim();
  if (!cleanInv) return "";
  if (synced) {
    return cleanInv;
  }
  const mode = resolveFiscalMode(config);
  if (mode === "SIMULATED") {
    return `PREVIEW|${cleanInv}|NTN:${config.ntn || ""}|AMT:${grandTotal}|TAX:${taxAmount}`;
  }
  // PENDING_OFFLINE / FAILED: leave QR empty until an official fiscal number is issued.
  return "";
}

/**
 * Generates a deterministic local PRA/FBR reference before live fiscalization.
 * Never claims live "SYNCED" / Code 100 without an actual PRA/FBR IMS response:
 * - `SIMULATED`: marks `"SIMULATED"` (sandbox/preview mode).
 * - `CLOUD_API` / `LOCAL_IMS`: marks `"PENDING_OFFLINE"` until live dispatch or local IMS confirms.
 */
export function generatePRAInvoiceResponse(
  usin: string,
  config: PRAConfig,
  grandTotal: number,
  taxAmount: number
): PRAFiscalResult {
  const mode = resolveFiscalMode(config);
  const isLive = mode !== "SIMULATED";
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, "");
  const suffix = usin.replace(/\D/g, "").slice(-6).padStart(6, "0");
  const posPart = config.posId?.trim() || "UNASSIGNED";
  const praInvoiceNumber = isLive
    ? `PENDING-${posPart}-${datePart}-${suffix}`
    : `SIM-${posPart}-${datePart}-${suffix}`;

  return {
    praInvoiceNumber,
    praQrPayload: buildFiscalQrPayload(
      praInvoiceNumber,
      false,
      config,
      grandTotal,
      taxAmount
    ),
    praSyncStatus: isLive ? "PENDING_OFFLINE" : "SIMULATED",
    responseCode:
      mode === "LOCAL_IMS"
        ? "AWAITING_LOCAL_IMS"
        : isLive
        ? "PENDING_LIVE_DISPATCH"
        : "SIMULATED",
  };
}

/** Blocks SSRF against private/loopback/link-local addresses for server-side Cloud API calls. */
export function isSafePublicHttpsEndpoint(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1" ||
    host === "[::1]"
  ) {
    return false;
  }
  // Reject raw IPv4 loopback / private / link-local ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Dispatches an invoice to the live PRA Punjab (`ims.pral.com.pk`) or FBR (`gw.fbr.gov.pk`)
 * Cloud HTTPS endpoint when `integrationMode === "CLOUD_API"`.
 * Falls back cleanly to `"PENDING_OFFLINE"` on network timeouts so POS never loses a sale.
 */
export async function dispatchPRAInvoice(
  payload: PRAFiscalPayload,
  config: PRAConfig,
  bearerTokenOverride?: string
): Promise<PRAFiscalResult> {
  const mode = resolveFiscalMode(config);
  const fallback = generatePRAInvoiceResponse(
    payload.USIN,
    config,
    payload.TotalBillAmount,
    payload.TotalTaxCharged
  );
  if (mode !== "CLOUD_API") {
    return fallback;
  }

  const endpoint = resolveCloudEndpoint(config);
  if (!isSafePublicHttpsEndpoint(endpoint)) {
    return {
      ...fallback,
      praSyncStatus: "FAILED",
      responseCode: "INVALID_ENDPOINT",
      errorMessage: "Cloud fiscal endpoint must be a public HTTPS URL.",
    };
  }

  if (!payload.POSID || payload.POSID <= 0) {
    return {
      ...fallback,
      praSyncStatus: "FAILED",
      responseCode: "MISSING_POSID",
      errorMessage: "Configure a valid numeric PRA/FBR POS ID before enabling Cloud Live mode.",
    };
  }

  const token = (bearerTokenOverride ?? config.apiToken ?? "").trim();
  if (!token) {
    return {
      ...fallback,
      praSyncStatus: "FAILED",
      responseCode: "MISSING_TOKEN",
      errorMessage: "Configure your PRA/FBR Cloud API Bearer token before enabling Cloud Live mode.",
    };
  }

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    });
    const data = (await res.json().catch(() => null)) as {
      InvoiceNumber?: string;
      Code?: string | number;
      Response?: string;
      Errors?: string | string[] | null;
    } | null;

    const codeStr = data?.Code !== undefined && data?.Code !== null ? String(data.Code).trim() : "";
    const invoiceNum = typeof data?.InvoiceNumber === "string" ? data.InvoiceNumber.trim() : "";

    if (res.ok && invoiceNum && (!codeStr || codeStr === "100")) {
      return {
        praInvoiceNumber: invoiceNum,
        praQrPayload: buildFiscalQrPayload(
          invoiceNum,
          true,
          config,
          payload.TotalBillAmount,
          payload.TotalTaxCharged
        ),
        praSyncStatus: "SYNCED",
        responseCode: codeStr || "100",
      };
    }

    const errText =
      (Array.isArray(data?.Errors) ? data?.Errors.join("; ") : data?.Errors) ||
      data?.Response ||
      `HTTP ${res.status}`;
    return {
      ...fallback,
      praSyncStatus: "FAILED",
      responseCode: codeStr || `HTTP_${res.status}`,
      errorMessage: String(errText).slice(0, 240),
    };
  } catch {
    return {
      ...fallback,
      praSyncStatus: "PENDING_OFFLINE",
      responseCode: "NETWORK_UNREACHABLE",
      errorMessage: "Fiscal gateway unreachable; queued for retry.",
    };
  }
}
