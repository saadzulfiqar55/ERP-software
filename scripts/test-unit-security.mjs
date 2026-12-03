#!/usr/bin/env node
/**
 * CI-ready Domain, Financial Integrity & Security Regression Test Suite.
 * Runs completely in-memory with zero database writes (`npm test`).
 */
import { register } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
register(pathToFileURL(path.join(here, "ts-loader.mjs")).href);

const crypto = await import("node:crypto");
const { toMinorUnits, fromMinorUnits, addMinor, assertBalancedJournal } = await import("@/core/money");
const { formatMinorMoney } = await import("@/lib/format");
const { calculateSalesTax } = await import("@/lib/tax-calculator");
const {
  buildPRAPayload,
  buildFiscalQrPayload,
  generatePRAInvoiceResponse,
  isSafePublicHttpsEndpoint,
  PRA_CLOUD_ENDPOINT,
  FBR_CLOUD_ENDPOINT,
} = await import("@/lib/pra-client");
const { POSService } = await import("@/modules/pos/pos.service");
const { AccountingService } = await import("@/modules/accounting/accounting.service");
const { assertSafeProductImageUrl, normalizeProductVariants } = await import("@/modules/inventory/inventory.service");
const { parseProductImport, parseStockImport, productTemplateCsv } = await import("@/modules/inventory/bulk-import");
const { PurchasingService } = await import("@/modules/purchasing/purchasing.service");
const { signJwt, verifyJwt } = await import("@/lib/auth-jwt");
const { hashPassword, verifyPassword, hashPin, verifyPin, migrateLegacyPins } = await import("@/lib/password");
const { generateTotpSecret, totpCodeAt, verifyTotp, currentTotpStep } = await import("@/lib/totp");
const {
  encryptSecret,
  decryptSecret,
  encryptTenantSecret,
  decryptTenantSecret,
  signPayload,
  verifyPayload,
  generateRecoveryCodes,
  hashRecoveryCode,
} = await import("@/lib/platform-crypto");
const { applyBrandingUpdate } = await import("@/core/saas/branding");
const { sanitizeNoSqlPayload } = await import("@/core/validation");
const { assertTenantWriteActive, buildTenantSubscription, hasTenantFeature } = await import("@/core/saas/entitlements");
const { buildScopedStateResponse } = await import("@/core/auth/state-scoper");
const { getCorsHeaders } = await import("@/lib/config");
const { mapDataLayerError } = await import("@/core/db");
const { isAllowedOutboxEntry } = await import("@/lib/crash-safe-store");
const {
  extractIdempotencyKey,
  computeRequestFingerprint,
  lookupIdempotencyRecord,
  storeIdempotencyRecord,
  idempotencyResponseHeaders,
  mapIdempotencyError,
} = await import("@/core/idempotency");

let passed = 0;
let failed = 0;
function check(suite, name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`PASS  [${suite}] ${name}`);
  } else {
    failed++;
    console.error(`FAIL  [${suite}] ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function makeFixtureDb() {
  const tenantId = "ten-ci-test";
  const now = new Date().toISOString();
  const ym = now.slice(0, 7);
  const admin = {
    id: "usr-admin", tenantId, branchId: "br-main", name: "Owner", username: "owner",
    role: "ADMIN", membershipRole: "OWNER", title: "Owner", avatarInitials: "OW", badgeColor: "#FF5B1F",
    email: "owner@ci.test", authType: "PASSWORD", pin: "", passwordHash: hashPassword("StrongPass!123"),
    permissions: { canEditPraSettings: true, canManageMenuPricing: true, canApproveDiscounts: true, canManageKhata: true, canViewFinancialReports: true },
  };
  const manager = {
    id: "usr-mgr", tenantId, branchId: "br-main", name: "Manager", username: "mgr",
    role: "MANAGER", membershipRole: "MANAGER", title: "Manager", avatarInitials: "MG", badgeColor: "#0E1B3D",
    email: "mgr@ci.test", authType: "PASSWORD", pin: "", passwordHash: hashPassword("MgrPass!123"),
    permissions: { canEditPraSettings: false, canManageMenuPricing: true, canApproveDiscounts: true, canManageKhata: false, canViewFinancialReports: true },
  };
  const cashier = {
    id: "usr-cash", tenantId, branchId: "br-main", name: "Cashier", username: "cashier",
    role: "CASHIER", membershipRole: "CASHIER", title: "Cashier", avatarInitials: "CS", badgeColor: "#19C39A",
    email: "cashier@ci.test", authType: "PASSWORD", pin: "", passwordHash: hashPassword("CashPass!123"),
    permissions: { canEditPraSettings: false, canManageMenuPricing: false, canApproveDiscounts: false, canManageKhata: false, canViewFinancialReports: false },
  };
  const retailProduct = {
    id: "prod-oil", tenantId, code: "OIL-01", name: "Cooking Oil", nameUrdu: "", segment: "RETAIL",
    category: "Grocery", kitchenStation: "SWEET_RETAIL", taxMode: "EXCLUSIVE", stockQty: 10, unit: "Bottle",
    variants: [
      { id: "var-1l", name: "1L", price: 500, priceMinor: 50000, costPrice: 400, stockQty: 10 },
      { id: "var-5l", name: "5L", price: 2400, priceMinor: 240000, costPrice: 2000, stockQty: 0 },
    ],
  };
  const restaurantProduct = {
    id: "prod-karahi", tenantId, code: "KRH-01", name: "Chicken Karahi", nameUrdu: "", segment: "RESTAURANT",
    category: "Karahi", kitchenStation: "KARAHI_HANDI", taxMode: "EXCLUSIVE", stockQty: 0, unit: "Portion",
    variants: [{ id: "var-full", name: "Full", price: 2000, priceMinor: 200000, costPrice: 1200 }],
  };
  const customer = {
    id: "party-cust-1", tenantId, name: "Bilal Traders", type: "CUSTOMER", phone: "0300-1111111",
    creditLimit: 1000, currentBalance: 0, currentBalanceMinor: 0,
  };
  const supplier = {
    id: "party-supp-1", tenantId, name: "Punjab Wholesale", type: "SUPPLIER", phone: "0300-2222222",
    creditLimit: 50000, currentBalance: 0, currentBalanceMinor: 0,
  };
  const praConfig = {
    restaurantName: "CI Mart", branchName: "Main", ntn: "1234567-8", strn: "32-77-1234", posId: "10042",
    imsEndpointUrl: "https://ims.pra.punjab.gov.pk/api/Live", apiToken: "SECRET_TOKEN",
    cashTaxRate: 16, cardTaxRate: 5, retailTaxRate: 18, serviceChargePercent: 5, praLiveMode: true,
  };
  const db = {
    tenant: {
      id: tenantId, slug: "ci-mart", name: "CI Mart", segment: "HYBRID", invoicePrefix: "SL",
      status: "ACTIVE", planId: "growth", subscription: buildTenantSubscription("growth", "ACTIVE"),
      ownerUserId: admin.id, ownerEmail: admin.email, createdAt: now,
    },
    praConfig,
    mongoConfig: { enabled: true, uri: "postgres://hidden", dbName: "postgres", engine: "POSTGRES_DRIZZLE", lastStatus: "Connected" },
    products: [structuredClone(retailProduct), structuredClone(restaurantProduct)],
    orders: [], erpInvoices: [],
    parties: [structuredClone(customer), structuredClone(supplier)],
    ledger: [],
    users: [structuredClone(admin), structuredClone(manager), structuredClone(cashier)],
    activeSession: null, sessionAuditLogs: [], immutableAuditLogs: [], idempotencyRecords: [],
    documentCounters: [],
    cashierShifts: [{
      id: "shift-1", tenantId, branchId: "br-main", openedAt: now, openedBy: "Cashier",
      status: "OPEN", openingFloatMinor: 500000, cashSalesMinor: 0, cardSalesMinor: 0,
      pettyCashPayoutsMinor: 0, expectedClosingCashMinor: 500000,
    }],
    fiscalPeriods: [{ tenantId, periodKey: ym, label: ym, isLocked: false }],
    purchaseOrders: [], goodsReceipts: [], waitingTasks: [], stockMonitor: [], restaurantTables: [], servers: [],
  };
  return { db, admin, manager, cashier, retailProduct, restaurantProduct, customer, supplier };
}

// 1. Money & Formatting
check("Money", "toMinorUnits avoids float drift", addMinor(toMinorUnits(0.1), toMinorUnits(0.2)) === 30);
check("Money", "fromMinorUnits preserves paisa (1050 -> 10.5)", fromMinorUnits(1050) === 10.5, `got ${fromMinorUnits(1050)}`);
check("Money", "formatMinorMoney preserves USD cents ($1.99)", formatMinorMoney(199, "USD").includes("1.99"), `got ${formatMinorMoney(199, "USD")}`);
{
  let threwUnbal = false;
  try { assertBalancedJournal([{ accountCode: "1", accountName: "A", debitMinor: 100, creditMinor: 0 }, { accountCode: "2", accountName: "B", debitMinor: 0, creditMinor: 99 }]); } catch { threwUnbal = true; }
  check("Money", "assertBalancedJournal rejects unbalanced", threwUnbal);
  let threwNeg = false;
  try { assertBalancedJournal([{ accountCode: "1", accountName: "A", debitMinor: -500, creditMinor: 0 }, { accountCode: "2", accountName: "B", debitMinor: 0, creditMinor: -500 }]); } catch { threwNeg = true; }
  check("Money", "assertBalancedJournal rejects negative lines", threwNeg);
}

// 2. Tax & PRA
{
  const { db, retailProduct, restaurantProduct } = makeFixtureDb();
  const cashRes = calculateSalesTax([{ cartItemId: "c1", productId: restaurantProduct.id, code: "KRH-01", name: "Karahi", nameUrdu: "", segment: "RESTAURANT", kitchenStation: "KARAHI_HANDI", variantId: "var-full", variantName: "Full", unitPrice: 2000, quantity: 1, taxMode: "EXCLUSIVE" }], "CASH", 0, db.praConfig, false);
  check("Tax/PRA", "Restaurant CASH 16% exclusive", cashRes.totalSalesTax === 320 && cashRes.grandTotal === 2320);

  const retailCard = calculateSalesTax([{ cartItemId: "c2", productId: retailProduct.id, code: "OIL-01", name: "Oil", nameUrdu: "", segment: "RETAIL", kitchenStation: "SWEET_RETAIL", variantId: "var-1l", variantName: "1L", unitPrice: 1000, quantity: 1, taxMode: "EXCLUSIVE" }], "CARD", 0, db.praConfig, false);
  check("Tax/PRA", "Retail item uses retailTaxRate (18%)", retailCard.totalSalesTax === 180, `got ${retailCard.totalSalesTax}`);

  const clampedSplit = calculateSalesTax([{ cartItemId: "c1", productId: restaurantProduct.id, code: "KRH-01", name: "Karahi", nameUrdu: "", segment: "RESTAURANT", kitchenStation: "KARAHI_HANDI", variantId: "var-full", variantName: "Full", unitPrice: 1000, quantity: 1, taxMode: "EXCLUSIVE" }], "SPLIT", 0, db.praConfig, false, 1.5);
  check("Tax/PRA", "SPLIT clamps splitCashRatio on cardPortionTax", (clampedSplit.cardPortionTax ?? -1) >= 0);

  const discRes = calculateSalesTax([{ cartItemId: "c1", productId: restaurantProduct.id, code: "KRH-01", name: "Karahi", nameUrdu: "", segment: "RESTAURANT", kitchenStation: "KARAHI_HANDI", variantId: "var-full", variantName: "Full", unitPrice: 1000, quantity: 1, taxMode: "EXCLUSIVE" }], "CASH", 200, db.praConfig, false);
  const praPayload = buildPRAPayload({
    id: "ord-1", tenantId: db.tenant.id, invoiceNumber: "SL-2026-00001", usin: "USIN-2026-00001", createdAt: new Date().toISOString(),
    orderType: "DINE_IN", customerName: "Walk-in",
    items: [{ cartItemId: "c1", productId: restaurantProduct.id, code: "KRH-01", name: "Karahi", nameUrdu: "", segment: "RESTAURANT", kitchenStation: "KARAHI_HANDI", variantId: "var-full", variantName: "Full", unitPrice: 1000, quantity: 1, taxMode: "EXCLUSIVE" }],
    paymentMethod: "CASH", cashPaid: 1000, cardPaid: 0, changeReturned: 72, taxBreakdown: discRes, cashierName: "Cashier",
  }, db.praConfig);
  const itemTaxSum = praPayload.Items.reduce((a, b) => a + b.TaxCharged, 0);
  check("Tax/PRA", "PRA line-item tax matches header on discount", itemTaxSum === praPayload.TotalTaxCharged, `${itemTaxSum} vs ${praPayload.TotalTaxCharged}`);

  const praResp = generatePRAInvoiceResponse("USIN-2026-00001", db.praConfig, discRes.grandTotal, discRes.totalSalesTax);
  check("Tax/PRA", "PRA live fallback does not fake SYNCED/100", praResp.praSyncStatus === "PENDING_OFFLINE" && praResp.responseCode !== "100");
}

// 3. POS Service
{
  const { db, cashier, manager, retailProduct, customer } = makeFixtureDb();
  const ok = POSService.completeSaleTransaction(db, {
    orderType: "TAKEAWAY", paymentMethod: "CASH", cashPaid: 600,
    items: [{ cartItemId: "i1", productId: retailProduct.id, code: "OIL-01", name: "Cooking Oil", nameUrdu: "", segment: "RETAIL", kitchenStation: "SWEET_RETAIL", variantId: "var-1l", variantName: "1L", unitPrice: 500, quantity: 1, taxMode: "EXCLUSIVE" }],
  }, cashier);
  check("POS", "Normal CASH checkout deducts stock & persists GL journal", ok.order.invoiceNumber.startsWith("SL-") && db.products[0].stockQty === 9 && db.ledger.length === 1);

  let c1Blocked = false;
  try {
    POSService.completeSaleTransaction(db, {
      orderType: "TAKEAWAY", paymentMethod: "CASH", cashPaid: 10,
      items: [{ cartItemId: "i2", productId: retailProduct.id, code: "OIL-01", name: "Cooking Oil", nameUrdu: "", segment: "RETAIL", kitchenStation: "SWEET_RETAIL", variantId: "FAKE_VAR", variantName: "Fake", unitPrice: 1, quantity: 2, taxMode: "EXEMPT" }],
    }, cashier);
  } catch { c1Blocked = true; }
  check("POS", "Rejects unknown variantId & client price tampering (P0-1)", c1Blocked && db.products[0].stockQty === 9);

  let discBlocked = false;
  try {
    POSService.completeSaleTransaction(db, {
      orderType: "TAKEAWAY", paymentMethod: "CASH", discountAmount: 50, cashPaid: 600,
      items: [{ cartItemId: "i3", productId: retailProduct.id, code: "OIL-01", name: "Cooking Oil", nameUrdu: "", segment: "RETAIL", kitchenStation: "SWEET_RETAIL", variantId: "var-1l", variantName: "1L", unitPrice: 500, quantity: 1, taxMode: "EXCLUSIVE" }],
    }, cashier);
  } catch { discBlocked = true; }
  check("POS", "Cashier blocked from applying discount override", discBlocked);

  let khataMissingBlocked = false;
  try {
    POSService.completeSaleTransaction(db, {
      orderType: "TAKEAWAY", paymentMethod: "KHATA_CREDIT",
      items: [{ cartItemId: "i4", productId: retailProduct.id, code: "OIL-01", name: "Cooking Oil", nameUrdu: "", segment: "RETAIL", kitchenStation: "SWEET_RETAIL", variantId: "var-1l", variantName: "1L", unitPrice: 500, quantity: 1, taxMode: "EXCLUSIVE" }],
    }, manager);
  } catch { khataMissingBlocked = true; }
  check("POS", "KHATA_CREDIT requires khataAccountId (P0-7)", khataMissingBlocked);

  let limitBlocked = false;
  try {
    POSService.completeSaleTransaction(db, {
      orderType: "TAKEAWAY", paymentMethod: "KHATA_CREDIT", khataAccountId: customer.id,
      items: [{ cartItemId: "i5", productId: retailProduct.id, code: "OIL-01", name: "Cooking Oil", nameUrdu: "", segment: "RETAIL", kitchenStation: "SWEET_RETAIL", variantId: "var-1l", variantName: "1L", unitPrice: 500, quantity: 3, taxMode: "EXCLUSIVE" }],
    }, manager);
  } catch { limitBlocked = true; }
  check("POS", "KHATA_CREDIT enforces party creditLimit", limitBlocked);

  db.cashierShifts[0].status = "CLOSED";
  const closedExpected = db.cashierShifts[0].expectedClosingCashMinor;
  POSService.completeSaleTransaction(db, {
    orderType: "TAKEAWAY", paymentMethod: "CASH", cashPaid: 600,
    items: [{ cartItemId: "i6", productId: retailProduct.id, code: "OIL-01", name: "Cooking Oil", nameUrdu: "", segment: "RETAIL", kitchenStation: "SWEET_RETAIL", variantId: "var-1l", variantName: "1L", unitPrice: 500, quantity: 1, taxMode: "EXCLUSIVE" }],
  }, cashier);
  check("POS", "CLOSED shift is not mutated by new sales", db.cashierShifts[0].expectedClosingCashMinor === closedExpected);
}

// 4. Accounting & Khata
{
  const { db, admin, customer } = makeFixtureDb();
  const entry = AccountingService.postVoucher(db, { partyId: customer.id, debitPkr: 100.40, creditPkr: 0, description: "Fractional", paymentMode: "CASH" }, admin);
  AccountingService.reverseEntry(db, entry.id, admin, "Undo");
  check("Accounting", "Reversing 100.40 PKR restores exact 0 paisa (P0-4)", db.parties[0].currentBalanceMinor === 0, `got ${db.parties[0].currentBalanceMinor}`);

  let dblRev = false;
  try { AccountingService.reverseEntry(db, entry.id, admin, "Again"); } catch { dblRev = true; }
  check("Accounting", "Double reversal rejected", dblRev);

  let dualBlocked = false;
  try { AccountingService.postVoucher(db, { partyId: customer.id, debitPkr: 500, creditPkr: 200, description: "Dual", paymentMode: "CASH" }, admin); } catch { dualBlocked = true; }
  check("Accounting", "Simultaneous debit & credit voucher rejected", dualBlocked);

  db.fiscalPeriods[0].isLocked = true;
  let lockBlocked = false;
  try { AccountingService.postVoucher(db, { partyId: customer.id, debitPkr: 100, creditPkr: 0, description: "Locked", paymentMode: "CASH" }, admin); } catch { lockBlocked = true; }
  check("Accounting", "Locked fiscal period rejects vouchers", lockBlocked);
}

// 5. Purchasing, Variant WAC & Bulk Import
{
  const { db, manager, supplier, retailProduct } = makeFixtureDb();
  const po = PurchasingService.saveOrder(db, {
    supplierId: supplier.id, place: true,
    lines: [{ itemKind: "PRODUCT", itemId: retailProduct.id, variantId: "var-5l", qtyOrdered: 10, unitCostMinor: 220000 }],
  }, manager);
  const { grn, po: afterRec } = PurchasingService.receive(db, { poId: po.id, lines: [{ poLineId: po.lines[0].id, qty: 10 }] }, manager);
  const var5l = db.products[0].variants.find((v) => v.id === "var-5l");
  check("Purchasing", "PO -> GRN sets RECEIVED & supplier AP", afterRec.status === "RECEIVED" && db.parties[1].currentBalanceMinor === -2200000 && grn.grnNumber.startsWith("GRN-"));
  check("Purchasing", "Multi-variant GRN WAC uses variant stock (P1-8)", var5l.costPrice === 2200 && var5l.stockQty === 10, `cost=${var5l.costPrice}, stock=${var5l.stockQty}`);

  const tmpl = parseProductImport(productTemplateCsv());
  check("BulkImport", "Template CSV parses cleanly", tmpl.errors.length === 0 && tmpl.rows.length > 0);
  const infRes = parseProductImport(`name,category,segment,variant,price\nBig,Grocery,RETAIL,Std,${"9".repeat(320)}`);
  check("BulkImport", "Rejects Infinity / absurd prices", infRes.errors.length > 0 && infRes.rows.length === 0);
  const stockRes = parseStockImport("name,sku,unit,quantity,reorder_level\nFlour,FL-1,kg,25,10");
  check("BulkImport", "Stock CSV parses valid rows", stockRes.errors.length === 0 && stockRes.rows.length === 1);

  let maxVarBlocked = false;
  try { normalizeProductVariants(Array.from({ length: 13 }, (_, i) => ({ id: `v${i}`, name: `V${i}`, price: 100 }))); } catch { maxVarBlocked = true; }
  check("Inventory", "normalizeProductVariants caps at 12", maxVarBlocked);

  let svgImgBlocked = false;
  try { assertSafeProductImageUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="); } catch { svgImgBlocked = true; }
  check("Inventory", "assertSafeProductImageUrl blocks SVG data URL (P1-3)", svgImgBlocked);
}

// 6. Security, Auth, Crypto & Data-Layer Errors
{
  const pwHash = hashPassword("MySecret!99");
  check("Security", "scrypt hash/verify", verifyPassword("MySecret!99", pwHash) && !verifyPassword("wrong", pwHash));

  const pinHash = hashPin("4829");
  const legacy = [{ pin: "1234", pinHash: undefined }];
  check("Security", "PIN hash & migration", verifyPin("4829", { pinHash }) && migrateLegacyPins(legacy) && legacy[0].pin === "" && verifyPin("1234", legacy[0]));

  process.env.JWT_SECRET = "ci_test_jwt_secret_key_that_is_over_32_characters_long";
  const { token } = signJwt({ sub: "u1", tid: "ten-1", name: "A", role: "ADMIN", email: "a@b.c", sid: "ses_1", authMethod: "JWT_PIN" }, 60);
  check("Security", "JWT sign/verify & tamper rejection", Boolean(verifyJwt(token)?.tid === "ten-1" && verifyJwt(token.slice(0, -4) + "AAAA") === null));

  const noExp = (() => {
    const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const p = Buffer.from(JSON.stringify({ sub: "u1", tid: "", sid: "ses_1" })).toString("base64url");
    const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${h}.${p}`).digest("base64url");
    return `${h}.${p}.${sig}`;
  })();
  check("Security", "verifyJwt rejects missing exp & empty tid", verifyJwt(noExp) === null);

  const secret = generateTotpSecret();
  const step = currentTotpStep();
  const code = totpCodeAt(secret, step);
  check("Security", "TOTP RFC 6238 & replay protection", verifyTotp(secret, code, null) === step && verifyTotp(secret, code, step) === null);

  const sealed = encryptSecret(secret);
  let tamperThrew = false;
  try { decryptSecret(sealed.slice(0, -3) + "xxx"); } catch { tamperThrew = true; }
  check("Security", "AES-256-GCM secret round-trip & tamper detection", decryptSecret(sealed) === secret && tamperThrew);

  const chTok = signPayload({ aid: "a1", stage: "TOTP", exp: Date.now() + 10000 });
  check("Security", "HMAC challenge sign/verify", Boolean(verifyPayload(chTok) && !verifyPayload(chTok + "x")));

  const codes = generateRecoveryCodes(10);
  check("Security", "Recovery codes normalize & hash", codes.length === 10 && hashRecoveryCode(codes[0]) === hashRecoveryCode(codes[0].toUpperCase().replace("-", "")));

  let svgBrandBlocked = false;
  try { applyBrandingUpdate(undefined, { logoDataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }); } catch { svgBrandBlocked = true; }
  check("Security", "Branding rejects SVG data URL", svgBrandBlocked);

  const dirty = JSON.parse('{"$ne":1,"a.b":2,"__proto__":{"polluted":true},"ok":"yes"}');
  const cleaned = sanitizeNoSqlPayload(dirty);
  check("Security", "sanitizeNoSqlPayload strips $, ., and __proto__", !("$ne" in cleaned) && !("a.b" in cleaned) && cleaned.polluted !== true && cleaned.ok === "yes");

  const { db, admin, cashier } = makeFixtureDb();
  const adminState = buildScopedStateResponse(db, admin);
  const cashierState = buildScopedStateResponse(db, cashier);
  check("Security", "State scoper withholds raw apiToken & isolates cashier", adminState.praConfig.apiToken === "" && adminState.praConfig.hasApiToken === true && cashierState.ledger.length === 0);

  check("Security", "Unknown planId fails closed", !hasTenantFeature({ ...db.tenant, planId: "nonexistent" }, "khata_ledger"));

  let suspBlocked = false;
  try { assertTenantWriteActive({ ...db.tenant, status: "SUSPENDED" }); } catch { suspBlocked = true; }
  check("Security", "Suspended tenant blocked from writes", suspBlocked);

  check("Security", "getCorsHeaders includes Vary: Origin & Idempotency-Key", getCorsHeaders("https://erp.stacklyra.com")["Vary"] === "Origin" && getCorsHeaders("https://erp.stacklyra.com")["Access-Control-Allow-Headers"].includes("Idempotency-Key"));
  check("DBErrors", "23505 maps to 409 Conflict (not 503)", mapDataLayerError({ code: "23505" })?.status === 409);
  check("DBErrors", "22P02 maps to 400 Invalid Data (not 503)", mapDataLayerError({ code: "22P02" })?.status === 400);
  check("DBErrors", "ECONNREFUSED maps to 503 Unavailable", mapDataLayerError({ code: "ECONNREFUSED" })?.status === 503);
}

// ─── 6. Universal API Idempotency ───
{
  const reqHeader = new Request("https://erp.stacklyra.com/api/orders", {
    method: "POST",
    headers: { "Idempotency-Key": "win-pos-001", "X-Idempotency-Key": "fallback-002" },
  });
  check("Idempotency", "Idempotency-Key header takes precedence", extractIdempotencyKey(reqHeader, { idempotencyKey: "body-003" }) === "win-pos-001");

  const reqXHeader = new Request("https://erp.stacklyra.com/api/orders", {
    method: "POST",
    headers: { "X-Idempotency-Key": "win-pos-002" },
  });
  check("Idempotency", "X-Idempotency-Key and body.idempotencyKey supported", extractIdempotencyKey(reqXHeader, {}) === "win-pos-002" && extractIdempotencyKey(new Request("https://erp.stacklyra.com/api/orders"), { idempotencyKey: "body-003" }) === "body-003" && extractIdempotencyKey(new Request("https://erp.stacklyra.com/api/orders"), {}) === undefined);

  const badKeys = [
    [new Request("https://erp.stacklyra.com/api/orders", { headers: { "Idempotency-Key": "has space" } }), {}],
    [new Request("https://erp.stacklyra.com/api/orders", { headers: { "Idempotency-Key": "a".repeat(129) } }), {}],
    [new Request("https://erp.stacklyra.com/api/orders", { headers: { "Idempotency-Key": "   " } }), {}],
    [new Request("https://erp.stacklyra.com/api/orders"), { idempotencyKey: 12345 }],
  ];
  let allBadRejected = true;
  for (const [req, body] of badKeys) {
    try {
      extractIdempotencyKey(req, body);
      allBadRejected = false;
    } catch (err) {
      const mapped = mapIdempotencyError(err);
      if (!mapped || mapped.status !== 400 || mapped.body.code !== "INVALID_IDEMPOTENCY_KEY") {
        allBadRejected = false;
      }
    }
  }
  check("Idempotency", "Malformed keys rejected with 400 INVALID_IDEMPOTENCY_KEY", allBadRejected);

  const fpA = computeRequestFingerprint({ b: 2, a: { y: 10, x: 5 }, idempotencyKey: "k-1" });
  const fpB = computeRequestFingerprint({ a: { x: 5, y: 10 }, b: 2 });
  const fpC = computeRequestFingerprint({ a: { x: 5, y: 11 }, b: 2 });
  check("Idempotency", "Canonical SHA-256 fingerprint ignores key order & idempotencyKey", fpA === fpB && fpA !== fpC);

  // In-memory mock TransactionContext for store/lookup/mismatch/v1-compat
  const memStore = new Map();
  const mockCtx = {
    async findIdempotency(scope, key) {
      return memStore.get(`${scope}::${key}`) ?? null;
    },
    async storeIdempotency(scope, key, responseStatus, responseBody) {
      memStore.set(`${scope}::${key}`, { responseStatus, responseBody });
    },
  };

  await storeIdempotencyRecord(mockCtx, "win-ord-42", "CREATE_ORDER:ten-1", 201, { order: { id: "ord-42" } }, fpA);
  const hit = await lookupIdempotencyRecord(mockCtx, "win-ord-42", "CREATE_ORDER:ten-1", fpB);
  check("Idempotency", "Exact replay returns stored v2 response payload", hit?.responseStatus === 201 && hit?.responseBody?.order?.id === "ord-42");

  let mismatchStatus = 0;
  let mismatchCode = "";
  try {
    await lookupIdempotencyRecord(mockCtx, "win-ord-42", "CREATE_ORDER:ten-1", fpC);
  } catch (err) {
    const mapped = mapIdempotencyError(err);
    mismatchStatus = mapped?.status ?? 0;
    mismatchCode = mapped?.body?.code ?? "";
  }
  check("Idempotency", "Key reuse with different payload throws 409 IDEMPOTENCY_KEY_REUSE_MISMATCH", mismatchStatus === 409 && mismatchCode === "IDEMPOTENCY_KEY_REUSE_MISMATCH");

  memStore.set("CREATE_ORDER:ten-1::legacy-v1", { responseStatus: 201, responseBody: { order: { id: "ord-legacy" } } });
  const legacyHit = await lookupIdempotencyRecord(mockCtx, "legacy-v1", "CREATE_ORDER:ten-1", fpA);
  check("Idempotency", "Backwards-compatible with legacy v1 stored records", legacyHit?.responseBody?.order?.id === "ord-legacy");

  check("Idempotency", "Replay header emitted only on replayed responses", idempotencyResponseHeaders(true)["X-Idempotent-Replayed"] === "true" && Object.keys(idempotencyResponseHeaders(false)).length === 0);
}

// ─── 7. Multi-Tenant PRA Punjab & FBR Pakistan Integration ───
{
  const { db, admin } = makeFixtureDb();
  db.praConfig.posId = "172692";
  db.praConfig.fiscalAuthority = "PRA_PUNJAB";
  db.praConfig.integrationMode = "LOCAL_IMS";
  db.praConfig.praLiveMode = true;

  const sampleOrder = {
    id: "ord-pra-1",
    invoiceNumber: "CI-2026-0001",
    usin: "USIN-2026-0001",
    createdAt: "2026-12-04T01:00:00.000Z",
    orderType: "DINE_IN",
    items: [{ cartItemId: "c1", productId: "p-food", code: "F1", name: "Biryani", nameUrdu: "", segment: "RESTAURANT", kitchenStation: "MAIN_KITCHEN", variantId: "v1", variantName: "Full", unitPrice: 1000, quantity: 1, taxMode: "EXCLUSIVE", taxRateSnapshot: 16 }],
    discountAmount: 0,
    serviceCharge: 0,
    paymentMethod: "CASH",
    cashPaid: 1160,
    cardPaid: 0,
    changeReturned: 0,
    taxBreakdown: { grossSubtotal: 1000, discountAmount: 0, taxableAmount: 1000, exemptAmount: 0, inclusiveTaxExtracted: 0, exclusiveTaxAdded: 160, totalSalesTax: 160, effectiveTaxRateLabel: "16%", serviceCharge: 0, grandTotal: 1160, cashPortionTax: 160, cardPortionTax: 0 },
    cashierName: "Owner",
  };

  const p1 = buildPRAPayload(sampleOrder, db.praConfig);
  const p3 = buildPRAPayload(sampleOrder, db.praConfig, { invoiceType: 3, refUsin: "USIN-2026-0001" });
  check("PRA/FBR", "POSID is numeric Int32 & Credit Note sets InvoiceType 3 + RefUSIN", typeof p1.POSID === "number" && p1.POSID === 172692 && p3.InvoiceType === 3 && p3.RefUSIN === "USIN-2026-0001" && p3.Items[0].InvoiceType === 3);

  check(
    "PRA/FBR",
    "QR encodes raw official InvoiceNumber when synced & empty when pending",
    buildFiscalQrPayload("17269226120400001", true, db.praConfig, 1160, 160) === "17269226120400001" &&
      buildFiscalQrPayload("PENDING-172692-0001", false, db.praConfig, 1160, 160) === ""
  );

  check(
    "PRA/FBR",
    "Cloud endpoint SSRF guard allows PRAL/FBR HTTPS & blocks loopback/private",
    isSafePublicHttpsEndpoint(PRA_CLOUD_ENDPOINT) &&
      isSafePublicHttpsEndpoint(FBR_CLOUD_ENDPOINT) &&
      !isSafePublicHttpsEndpoint("http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel") &&
      !isSafePublicHttpsEndpoint("https://127.0.0.1/steal") &&
      !isSafePublicHttpsEndpoint("https://169.254.169.254/latest/meta-data") &&
      !isSafePublicHttpsEndpoint("https://10.0.0.5/internal")
  );

  const sealedTok = encryptTenantSecret("pra-live-secret-token-xyz");
  check(
    "PRA/FBR",
    "Tenant Bearer token AES-256-GCM encryption at rest & legacy plaintext compat",
    sealedTok.startsWith("enc:v1.") &&
      sealedTok !== "pra-live-secret-token-xyz" &&
      encryptTenantSecret(sealedTok) === sealedTok &&
      decryptTenantSecret(sealedTok) === "pra-live-secret-token-xyz" &&
      decryptTenantSecret("legacy-plain-tok") === "legacy-plain-tok"
  );

  const tbWithFee = calculateSalesTax(sampleOrder.items, "CASH", 0, { ...db.praConfig, posServiceFeePkr: 1 });
  check("PRA/FBR", "Optional Rs. 1 POS Service Fee added cleanly to grandTotal", tbWithFee.posServiceFee === 1 && tbWithFee.grandTotal === 1161);

  const localSale = POSService.completeSaleTransaction(
    db,
    {
      orderType: "DINE_IN",
      paymentMethod: "CASH",
      cashPaid: 2500,
      items: [{ cartItemId: "c1", productId: "prod-karahi", variantId: "var-full", quantity: 1 }],
      localPraResult: { invoiceNumber: "172692261204000099", responseCode: "100" },
    },
    admin
  );
  check(
    "PRA/FBR",
    "LOCAL_IMS mode accepts verified IMS.exe invoiceNumber as SYNCED + raw QR",
    localSale.order.praSyncStatus === "SYNCED" &&
      localSale.order.praInvoiceNumber === "172692261204000099" &&
      localSale.order.praQrPayload === "172692261204000099"
  );

  db.praConfig.integrationMode = "SIMULATED";
  db.praConfig.praLiveMode = false;
  const simSale = POSService.completeSaleTransaction(
    db,
    {
      orderType: "DINE_IN",
      paymentMethod: "CASH",
      cashPaid: 2500,
      items: [{ cartItemId: "c2", productId: "prod-karahi", variantId: "var-full", quantity: 1 }],
      localPraResult: { invoiceNumber: "172692261204000999", responseCode: "100" },
    },
    admin
  );
  check("PRA/FBR", "SIMULATED mode ignores forged localPraResult", simSale.order.praSyncStatus === "SIMULATED");
}

// ─── 8. Audit v0.9.0 P0 & Financial Safety Regression Tests ───
{
  // P0-8: Multi-line voucher reversal mirrors original GL lines (does not hit 1010-CASH-BANK)
  const { db, admin, manager, cashier } = makeFixtureDb();
  db.parties[0].creditLimit = 50000;
  const creditSale = POSService.completeSaleTransaction(
    db,
    {
      orderType: "TAKEAWAY",
      paymentMethod: "KHATA_CREDIT",
      khataAccountId: "party-cust-1",
      items: [{ cartItemId: "c-oil", productId: "prod-oil", variantId: "var-1l", quantity: 2 }],
    },
    admin
  );
  const origLedger = db.ledger.find((l) => l.relatedOrderId === creditSale.order.id);
  const rev = AccountingService.reverseEntry(db, origLedger.id, admin, "Audit test reversal");
  const revCodes = new Set((rev.journalLines || []).map((l) => l.accountCode));
  const revDebits = (rev.journalLines || []).reduce((s, l) => s + l.debitMinor, 0);
  const revCredits = (rev.journalLines || []).reduce((s, l) => s + l.creditMinor, 0);
  check(
    "Audit-P0",
    "P0-8: Multi-line Khata reversal mirrors Revenue, GST, COGS & Inventory (not Cash)",
    revDebits === revCredits &&
      revCodes.has("4010-SALES-REVENUE") &&
      revCodes.has("2210-PRA-GST-PAYABLE") &&
      revCodes.has("5010-COGS") &&
      revCodes.has("1300-INVENTORY") &&
      !revCodes.has("1010-CASH-BANK") &&
      db.parties[0].currentBalanceMinor === 0
  );

  // P0-3: POS Void / Refund (RBAC, stock restore, shift adjust, Credit Note Type 3, no double void)
  const { db: dbVoid, admin: vAdmin, manager: vMgr, cashier: vCash } = makeFixtureDb();
  const retailCashSale = POSService.completeSaleTransaction(
    dbVoid,
    {
      orderType: "TAKEAWAY",
      paymentMethod: "CASH",
      cashPaid: 1500,
      items: [{ cartItemId: "c-v1", productId: "prod-oil", variantId: "var-1l", quantity: 2 }],
    },
    vCash
  );
  const stockAfterSale = dbVoid.products[0].stockQty;
  let nonAdminVoidBlocked = false;
  try {
    POSService.voidSaleTransaction(dbVoid, retailCashSale.order, "Mistake", vCash);
  } catch (e) {
    nonAdminVoidBlocked = String(e.message).includes("Access Denied");
  }
  try {
    POSService.voidSaleTransaction(dbVoid, retailCashSale.order, "Mistake", vMgr);
    nonAdminVoidBlocked = false;
  } catch (e) {
    nonAdminVoidBlocked = nonAdminVoidBlocked && String(e.message).includes("Access Denied");
  }
  const voidRes = POSService.voidSaleTransaction(dbVoid, retailCashSale.order, "Wrong qty", vAdmin);
  let doubleVoidBlocked = false;
  try {
    POSService.voidSaleTransaction(dbVoid, voidRes.voidedOrder, "Again", vAdmin);
  } catch (e) {
    doubleVoidBlocked = String(e.message).includes("already voided");
  }
  check(
    "Audit-P0",
    "P0-3: Void enforces pos:sale:void (ADMIN only), restores stock, adjusts shift, emits InvoiceType 3 & blocks double void",
    nonAdminVoidBlocked &&
      doubleVoidBlocked &&
      stockAfterSale === 8 &&
      dbVoid.products[0].stockQty === 10 &&
      dbVoid.products[0].variants[0].stockQty === 10 &&
      dbVoid.cashierShifts[0].cashSalesMinor === 0 &&
      voidRes.voidedOrder.isVoided === true &&
      voidRes.creditNotePraPayload.InvoiceType === 3 &&
      voidRes.creditNotePraPayload.RefUSIN === retailCashSale.order.usin
  );

  // P0-9: Trial & billing period expiry enforced on writes
  let trialExpCode = "";
  try {
    assertTenantWriteActive({
      ...db.tenant,
      status: "TRIALING",
      subscription: {
        ...db.tenant.subscription,
        status: "TRIALING",
        trialEndsAt: "2020-01-01T00:00:00.000Z",
      },
    });
  } catch (e) {
    trialExpCode = e.code || "";
  }
  let periodExpCode = "";
  try {
    assertTenantWriteActive({
      ...db.tenant,
      status: "ACTIVE",
      subscription: {
        ...db.tenant.subscription,
        status: "ACTIVE",
        currentPeriodEnd: "2020-01-01T00:00:00.000Z",
      },
    });
  } catch (e) {
    periodExpCode = e.code || "";
  }
  check(
    "Audit-P0",
    "P0-9: Expired TRIALING and expired ACTIVE periods are blocked on writes (402)",
    trialExpCode === "TRIAL_EXPIRED" && periodExpCode === "SUBSCRIPTION_EXPIRED"
  );

  // P0-5: Offline outbox endpoint allowlist blocks privilege-escalation routes
  check(
    "Audit-P0",
    "P0-5: Outbox allowlist permits POS/invoices/state & blocks /api/users and /api/platform",
    isAllowedOutboxEntry({ url: "/api/orders", method: "POST" }) &&
      isAllowedOutboxEntry({ url: "/api/invoices", method: "POST" }) &&
      isAllowedOutboxEntry({ url: "/api/state", method: "PUT" }) &&
      !isAllowedOutboxEntry({ url: "/api/users", method: "POST" }) &&
      !isAllowedOutboxEntry({ url: "/api/platform/tenants", method: "POST" })
  );

  // P1-16: Retail item sold for cash snapshots retailTaxRate (18%), not restaurant cashTaxRate (16%)
  check(
    "Audit-P1",
    "P1-16: Retail item snapshots retailTaxRate (18%) in POS order & PRA payload",
    retailCashSale.order.items[0].taxRateSnapshot === 18 &&
      retailCashSale.praPayload.Items[0].TaxRate === 18
  );

  // P1-17: Fiscal period uses Asia/Karachi month (2026-12-31T20:00Z == 2027-01-01 01:00 PKT)
  const { db: dbPkt } = makeFixtureDb();
  dbPkt.fiscalPeriods = [
    { tenantId: dbPkt.tenant.id, periodKey: "2026-12", label: "Dec 2026", isLocked: true },
  ];
  let pktOpenOk = true;
  try {
    AccountingService.assertFiscalPeriodOpen(dbPkt, "2026-12-31T20:00:00.000Z");
  } catch {
    pktOpenOk = false;
  }
  check("Audit-P1", "P1-17: Fiscal period boundary uses Pakistan time (Asia/Karachi)", pktOpenOk);

  // P1-18: creditLimit === 0 blocks Khata credit instead of granting unlimited credit
  const { db: dbZero, admin: zAdmin } = makeFixtureDb();
  dbZero.parties[0].creditLimit = 0;
  let zeroLimitBlocked = false;
  try {
    POSService.completeSaleTransaction(
      dbZero,
      {
        orderType: "TAKEAWAY",
        paymentMethod: "KHATA_CREDIT",
        khataAccountId: "party-cust-1",
        items: [{ cartItemId: "c-z1", productId: "prod-oil", variantId: "var-1l", quantity: 1 }],
      },
      zAdmin
    );
  } catch (e) {
    zeroLimitBlocked = String(e.message).includes("credit limit is PKR 0");
  }
  check("Audit-P1", "P1-18: creditLimit === 0 disables Khata credit (not unlimited)", zeroLimitBlocked);
}

console.log(`\n=== ${passed} passed, ${failed} failed (total ${passed + failed}) ===`);
process.exit(failed ? 1 : 0);
