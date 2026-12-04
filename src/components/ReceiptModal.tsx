"use client";

import { kitchenStationLabel } from "@/lib/kitchen-stations";
import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Order, PRAConfig } from "@/lib/types";
import { buildPRAPayload, resolveFiscalAuthority } from "@/lib/pra-client";
import { CheckCircle2, Printer, X } from "lucide-react";
import { Button, SegmentedButton, StatusChip } from "@/components/ui/m3";

interface ReceiptModalProps {
  order: Order | null;
  praConfig: PRAConfig;
  onClose: () => void;
  /** The business's own logo, printed at the top of the customer receipt. */
  logoUrl?: string;
  /** Owner-set business name; falls back to the name in the tax settings. */
  businessName?: string;
}

function PRAQrMatrix({ value }: { value: string }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const trimmed = (value || "").trim();
    if (!trimmed) {
      setDataUrl(null);
      return;
    }
    QRCode.toDataURL(trimmed, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 160,
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [value]);

  if (!value || !value.trim()) {
    return (
      <div className="w-28 h-28 mx-auto border border-dashed border-md-outline-variant rounded-lg flex items-center justify-center text-[10px] text-md-on-surface-variant px-2 text-center">
        Pending PRA fiscalization
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div className="w-28 h-28 mx-auto border border-md-outline-variant rounded-lg flex items-center justify-center text-[10px] text-md-on-surface-variant">
        Generating QR…
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- generated QR data URL
    <img
      src={dataUrl}
      alt="PRA e-IMS Verification QR Code"
      className="w-28 h-28 mx-auto border border-md-on-surface p-1 bg-white rounded"
    />
  );
}

function praStatusBadge(status: Order["praSyncStatus"]): {
  label: string;
  variant: "success" | "warning" | "error" | "neutral";
} {
  switch (status) {
    case "SYNCED":
      return { label: "PRA Fiscalized", variant: "success" };
    case "SIMULATED":
      return { label: "PRA Sandbox Preview", variant: "neutral" };
    case "PENDING_OFFLINE":
      return { label: "Offline · Pending PRA", variant: "warning" };
    case "FAILED":
      return { label: "PRA Sync Failed", variant: "error" };
    case "EXEMPT":
      return { label: "Tax Exempt", variant: "neutral" };
    default:
      return { label: String(status), variant: "neutral" };
  }
}

export default function ReceiptModal({ order, praConfig, onClose, logoUrl, businessName }: ReceiptModalProps) {
  const [activeView, setActiveView] = useState<"CUSTOMER_BILL" | "KOT" | "PRA_JSON">(
    "CUSTOMER_BILL"
  );

  useEffect(() => {
    if (!order) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [order, onClose]);

  if (!order) return null;

  const praPayload = buildPRAPayload(order, praConfig);
  const badge = praStatusBadge(order.praSyncStatus);
  const authority = resolveFiscalAuthority(praConfig);
  const authorityShort = authority === "FBR_PAKISTAN" ? "FBR" : "PRA";
  const authorityTitle =
    authority === "FBR_PAKISTAN"
      ? "Federal Board of Revenue (FBR POS)"
      : "Punjab Revenue Authority (e-IMS)";
  const verifyFooter =
    order.praSyncStatus === "SIMULATED"
      ? "SANDBOX PREVIEW — NOT FISCALIZED WITH PRA/FBR"
      : order.praSyncStatus !== "SYNCED"
      ? "PENDING FISCAL SYNC — OFFICIAL NUMBER NOT YET ISSUED"
      : authority === "FBR_PAKISTAN"
      ? "Verify via FBR TaxAsaan App or SMS 9966"
      : "Verify via PRA Sahulat App or e.pra.punjab.gov.pk";

  const stationGroups = order.items.reduce<Record<string, typeof order.items>>((acc, item) => {
    const key = item.kitchenStation;
    if (!acc[key]) acc[key] = [];
    acc[key].push(item);
    return acc;
  }, {});

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Invoice ${order.invoiceNumber}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-(--md-scrim) backdrop-blur-[2px] p-4 md-anim-fade"
    >
      <div className="bg-md-surface-container-lowest rounded-[28px] shadow-(--md-elevation-3) max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden md-anim-dialog">
        {/* Top Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-md-surface-container-low border-b border-md-divider">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-md-primary-container text-md-on-primary-container flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5" strokeWidth={1.8} />
            </div>
            <div>
              <div className="font-medium text-md-on-surface text-base flex items-center gap-2 flex-wrap">
                <span>Invoice {order.invoiceNumber}</span>
                <StatusChip label={badge.label} variant={badge.variant} />
              </div>
              <div className="text-xs font-mono text-md-on-surface-variant">
                PRA Fiscal Invoice #: {order.praInvoiceNumber}
              </div>
            </div>
          </div>
          <Button variant="icon" aria-label="Close dialog" onClick={onClose}>
            <X className="w-5 h-5" strokeWidth={1.8} />
          </Button>
        </div>

        {/* View Switcher */}
        <div className="flex items-center justify-between px-5 py-2.5 bg-md-surface-container-lowest border-b border-md-divider gap-2 flex-wrap shrink-0">
          <SegmentedButton
            value={activeView}
            onChange={setActiveView}
            options={[
              { value: "CUSTOMER_BILL", label: "80mm Receipt" },
              { value: "KOT", label: "Kitchen KOT" },
              { value: "PRA_JSON", label: "PRA JSON" },
            ]}
          />

          <Button
            variant="filled"
            size="sm"
            disabled={activeView === "PRA_JSON"}
            icon={<Printer className="w-4 h-4" strokeWidth={1.8} />}
            onClick={() => window.print()}
          >
            Print 80mm Slip
          </Button>
        </div>

        {/* Body — items-start + h-fit ensures tall receipts expand inside the card border cleanly without clipping */}
        <div className="p-5 overflow-y-auto flex-1 flex items-start justify-center bg-md-surface">
          {activeView === "CUSTOMER_BILL" && (
            <div
              id="printable-receipt"
              className="w-full max-w-[340px] h-fit shrink-0 bg-md-surface-container-lowest text-md-on-surface p-5 rounded-2xl border border-md-outline-variant shadow-(--md-elevation-1) font-mono text-xs leading-relaxed"
            >
              <div className="text-center border-b-2 border-dashed border-md-on-surface pb-3">
                {logoUrl && (
                  // eslint-disable-next-line @next/next/no-img-element -- data URL logo
                  <img src={logoUrl} alt="" className="mx-auto mb-2 max-h-16 max-w-[160px] object-contain" />
                )}
                <div className="text-base font-bold tracking-tight">
                  {businessName || praConfig.restaurantName}
                </div>
                <div className="text-[11px] mt-1">{praConfig.branchName}</div>
                <div className="text-[11px] mt-1 font-medium">
                  NTN: {praConfig.ntn} | STRN: {praConfig.strn}
                </div>
                <div className="text-[11px]">PRA POS ID: {praConfig.posId}</div>
              </div>

              <div className="py-2.5 border-b border-dashed border-md-on-surface text-[11px] space-y-0.5">
                <div className="flex justify-between">
                  <span>INV #: {order.invoiceNumber}</span>
                  <span className="font-bold">{order.orderType.replace("_", " ")}</span>
                </div>
                <div className="flex justify-between">
                  <span>DATE: {new Date(order.createdAt).toLocaleDateString()}</span>
                  <span>TIME: {new Date(order.createdAt).toLocaleTimeString()}</span>
                </div>
                {order.tableNumber && (
                  <div className="flex justify-between">
                    <span>TABLE: {order.tableNumber}</span>
                    <span>SERVER: {order.waiterName || "Main Hall"}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>CUSTOMER: {order.customerName || "Walk-in"}</span>
                  <span>MODE: {order.paymentMethod}</span>
                </div>
              </div>

              <div className="py-2 border-b border-dashed border-md-on-surface">
                <div className="flex justify-between font-bold border-b border-md-on-surface pb-1 mb-1.5 text-[11px]">
                  <span>ITEM / PORTION</span>
                  <span>QTY x RATE = TOTAL</span>
                </div>
                <div className="space-y-2">
                  {order.items.map((item) => (
                    <div key={item.cartItemId} className="text-[11px]">
                      <div className="font-medium">{item.name}</div>
                      <div className="flex justify-between text-[10px]">
                        <span>[{item.variantName}]</span>
                        <span className="font-bold tabular-nums">
                          {item.quantity} x {item.unitPrice.toLocaleString()} ={" "}
                          {(item.quantity * item.unitPrice).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="py-2.5 border-b-2 border-dashed border-md-on-surface space-y-1 text-[11px] tabular-nums">
                <div className="flex justify-between">
                  <span>Gross Subtotal:</span>
                  <span>PKR {order.taxBreakdown.grossSubtotal.toLocaleString()}</span>
                </div>
                {order.discountAmount > 0 && (
                  <div className="flex justify-between">
                    <span>Discount:</span>
                    <span>- PKR {order.discountAmount.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Taxable Value:</span>
                  <span>PKR {order.taxBreakdown.taxableAmount.toLocaleString()}</span>
                </div>
                <div className="flex justify-between font-medium">
                  <span>{authorityShort} GST ({order.taxBreakdown.effectiveTaxRateLabel}):</span>
                  <span>PKR {order.taxBreakdown.totalSalesTax.toLocaleString()}</span>
                </div>
                {order.taxBreakdown.serviceCharge > 0 && (
                  <div className="flex justify-between">
                    <span>Service Charge:</span>
                    <span>PKR {order.taxBreakdown.serviceCharge.toLocaleString()}</span>
                  </div>
                )}
                {(order.taxBreakdown.posServiceFee ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span>POS Service Fee:</span>
                    <span>PKR {(order.taxBreakdown.posServiceFee ?? 0).toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold border-t border-md-on-surface pt-1.5 mt-1">
                  <span>NET PAYABLE:</span>
                  <span>PKR {order.taxBreakdown.grandTotal.toLocaleString()}</span>
                </div>
              </div>

              <div className="pt-3 text-center space-y-1.5">
                <div className="text-[11px] font-bold uppercase">
                  {order.praSyncStatus === "SIMULATED"
                    ? `${authorityTitle} · SANDBOX PREVIEW`
                    : authorityTitle}
                </div>
                {order.isVoided && (
                  <div className="border-2 border-md-error text-md-error py-1 px-2 font-bold text-[11px] rounded uppercase">
                    VOIDED / REFUNDED{order.voidCreditNoteNumber ? ` (${order.voidCreditNoteNumber})` : ""}
                  </div>
                )}
                <div className="bg-md-primary-container text-md-on-primary-container py-1 px-2 font-bold text-[11px] rounded break-all">
                  {order.praSyncStatus === "SIMULATED" ? "PREVIEW REF #: " : `${authorityShort} INV #: `}
                  {order.praInvoiceNumber}
                </div>
                <div className="py-1.5">
                  <PRAQrMatrix value={order.praQrPayload} />
                </div>
                <div className="text-[10px] font-medium break-words">{verifyFooter}</div>
              </div>
            </div>
          )}

          {activeView === "KOT" && (
            <div
              id="printable-receipt"
              className="w-full max-w-[340px] h-fit shrink-0 bg-md-surface-container-lowest text-md-on-surface p-5 rounded-2xl border border-md-outline-variant shadow-(--md-elevation-1) font-mono text-xs"
            >
              <div className="text-center border-b-2 border-md-on-surface pb-2 mb-3">
                <div className="text-base font-bold">KITCHEN ORDER TICKET (KOT)</div>
                <div className="text-xs font-bold mt-0.5">
                  {order.orderType} — {order.tableNumber || "Counter"}
                </div>
                <div className="text-[11px]">
                  Order: {order.invoiceNumber} | Time:{" "}
                  {new Date(order.createdAt).toLocaleTimeString()}
                </div>
              </div>

              <div className="space-y-4">
                {Object.entries(stationGroups).map(([station, items]) => (
                  <div
                    key={station}
                    className="border border-md-outline-variant p-2.5 rounded-xl"
                  >
                    <div className="bg-md-secondary-container text-md-on-secondary-container px-2.5 py-1 font-bold text-[11px] rounded mb-2">
                      STATION: {kitchenStationLabel(station).toUpperCase()}
                    </div>
                    <div className="space-y-2">
                      {items.map((item) => (
                        <div
                          key={item.cartItemId}
                          className="border-b border-dashed border-md-outline-variant pb-1 last:border-b-0"
                        >
                          <div className="flex justify-between font-bold text-xs">
                            <span>
                              {item.quantity}x {item.name}
                            </span>
                            <span>[{item.variantName}]</span>
                          </div>
                          {item.notes && (
                            <div className="text-[11px] font-medium bg-md-warning-container text-md-on-warning-container px-2 py-0.5 rounded mt-1">
                              * CHEF NOTE: {item.notes}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeView === "PRA_JSON" && (
            <div className="w-full space-y-3">
              <div className="p-3.5 rounded-2xl bg-md-surface-container-lowest border border-md-outline-variant text-xs text-md-on-surface flex items-center justify-between">
                <div>
                  <span className="font-medium">Endpoint:</span>{" "}
                  <code className="text-md-primary bg-md-primary-container/40 px-2 py-0.5 rounded font-mono">
                    {praConfig.imsEndpointUrl}
                  </code>
                </div>
                <StatusChip
                  label={
                    order.praResponseCode
                      ? `${badge.label} (${order.praResponseCode})`
                      : badge.label
                  }
                  variant={badge.variant}
                />
              </div>
              <pre className="bg-md-surface-container-low text-md-on-surface border border-md-outline-variant rounded-2xl p-4 text-xs font-mono overflow-x-auto">
                {JSON.stringify(praPayload, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
