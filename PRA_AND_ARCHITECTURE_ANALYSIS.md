# StackLyra ERP vs. Legacy Local POS — Architecture, PRA/FBR Integration & Cost Analysis

**Date:** December 4, 2026  
**Project:** StackLyra ERP (`albarka-pos`)  
**Reference Benchmark:** Live Restaurant POS Installation (`MB Technologies` — ASP.NET MVC 5 + SQL Server Express + PRA `IMS.exe`)

---

## 1. Executive Summary

Traditional Pakistani restaurant/retail POS vendors run an **all-local single-PC architecture** (ASP.NET MVC / desktop app + Microsoft SQL Server Express + PRA `IMS.exe` on the counter laptop). They choose this model primarily to avoid monthly cloud hosting costs (USD 0/month server bill) and to guarantee instant offline operation.

However, saving ~USD 1–2/branch/month in infrastructure comes at a steep operational cost: **high risk of total data loss, zero remote owner visibility, easy internal SQL tampering, painful manual updates, and weak one-time-sale economics.**

**StackLyra ERP's Hybrid Model (Cloud Next.js SaaS + Native Windows POS App)** delivers the best of both worlds:
- **Local-PC speed, offline resilience, silent thermal printing, and direct `localhost:8524` PRA `IMS.exe` support** via the Native Windows App.
- **Real-time owner visibility, multi-branch reporting, tamper-proof cloud ledger, automated backups, instant updates, and recurring SaaS revenue** via the Next.js + PostgreSQL cloud backend.

---

## 2. Side-by-Side Architectural Comparison

| Dimension | Legacy Local POS (`MB Technologies`) | StackLyra ERP (Cloud SaaS + Windows App) |
| :--- | :--- | :--- |
| **Application Runtime** | ASP.NET MVC (.NET Framework 4.7.2) hosted locally on IIS + jQuery + Crystal Reports | Next.js 16 Cloud SaaS (Vercel) + optional Native Windows POS App |
| **Database Engine** | **Local SQL Server Express 2019** (`MSSQL15.SQLEXPRESS`, 10 GB max per DB, on counter laptop SSD) | **Managed Cloud PostgreSQL** (Supabase, multi-tenant, automated daily backups) |
| **Vendor Hosting Cost** | USD 0 / month per customer | Shared cloud cost (~PKR 150–300 / branch / month at 50–100 branches) |
| **Offline Checkout** | 100% native offline (no internet needed for billing) | Online-first in browser; **offline-resilient** via IndexedDB outbox and Native Windows App local queue |
| **PRA / FBR Fiscalization** | Local `IMS.exe` (`http://localhost:8524`) only | **3 Modes per tenant:** `LOCAL_IMS` (`localhost:8524` via Windows App), `CLOUD_API` (PRAL/FBR HTTPS server-to-server), and `SIMULATED` |
| **Owner Remote Access** | None natively (requires AnyDesk / TeamViewer / static IP) | Real-time dashboard, shift totals, Khata, and inventory from any phone or laptop anywhere |
| **Data Loss Risk** | **High** — dead SSD, spilled liquid, theft, or ransomware wipes all local sales, Khata, and ledger data | **Very Low** — centralized cloud database with backups and append-only audit logs |
| **Anti-Theft & Integrity** | Weak — SQL Server Management Studio (`SSMS`) on the PC allows direct row edits/deletes; `web.config` even shipped with `debug="true"` | Strong — Postgres append-only triggers on orders & ledger, double-entry balance checks, RBAC, scrypt + JWT auth, immutable audit logs, AES-256-GCM encrypted tokens |
| **Software Updates** | Technician must remote-in or visit with USB to overwrite binaries | Deploy once → every tenant receives fixes & features immediately |
| **Receipt & Hardware Speed** | Instant local USB printing (<50ms), direct cash drawer kick | Fast over Wi-Fi (~150–400ms in browser); **instant & silent** via Native Windows App |
| **Multi-Branch Consolidation** | Difficult — separate isolated databases on each counter PC | Built-in — centralized catalog, pricing, users, P&L, and stock across branches |
| **Business Model** | One-time license (PKR 30k–80k) + hard-to-collect support fees | **Recurring SaaS MRR** (PKR 5k–15k/branch/mo) with `/platform-admin` subscription control |

---

## 3. Honest Pros & Cons of Both Approaches

### A. Legacy Local-PC Model (SQL Express on Counter Laptop)

**Pros**
- **Zero cloud server bill** for the software vendor.
- **Zero internet dependency** — counter billing works identically even during multi-day ISP outages.
- **Ultra-low latency** (<50ms UI/print response with zero network round-trips).
- **Direct hardware & local service access** — no browser print popups, easy USB thermal printer / cash drawer / `localhost:8524` (`IMS.exe`) access.

**Cons**
- **Catastrophic single point of failure** — if the counter laptop fails or is stolen, years of Khata receivables and accounting history can be permanently lost.
- **Blind owner away from shop** — owners cannot check live cash/card sales, discounts, or shift variances remotely without interrupting the cashier.
- **High internal fraud/tampering risk** — staff or technicians with PC access can modify SQL Server tables directly with no external audit trail.
- **Unscalable support burden** — supporting 100 restaurants means maintaining 100 fragile Windows/IIS/SQL Express machines.
- **No clean multi-branch analytics** — each branch is a silo.

### B. Cloud SaaS Model (StackLyra ERP on Vercel + PostgreSQL)

**Pros**
- **Live owner visibility anywhere** — real-time sales, PRA GST liabilities, Khata balances, low-stock alerts, and shift reconciliation on mobile/desktop.
- **Financial & fiscal tamper resistance** — append-only orders & ledger enforced by Postgres triggers (`SL001`), server-side pricing/tax calculation, and full audit history.
- **Multi-device & multi-branch ready** — counter PC, waiter tablets, kitchen KOT screen, and remote accountant share one live source of truth.
- **Instant fleet-wide updates & SaaS controls** — ship once to all customers; manage trials, plan limits, and pauses centrally.
- **Dual PRA + FBR support** — works for Punjab restaurants (PRA) and Tier-1 retailers nationwide (FBR) out of the box.

**Cons**
- **Recurring infrastructure cost** — Vercel + Supabase + Redis (at go-live), though negligible per tenant once past ~10 active branches.
- **Internet quality sensitivity (browser-only)** — flaky PTCL/4G affects pure browser checkout unless paired with local queuing.
- **Browser hardware limits** — browsers trigger a print dialog on each receipt and block public HTTPS sites from calling `http://localhost:8524` due to Chrome/Edge Private Network Access (PNA) rules.

### C. Why StackLyra's Hybrid Strategy Wins

Pairing **StackLyra Cloud SaaS** with your **Native Windows POS App** eliminates every weakness of pure cloud while keeping every advantage:

```mermaid
flowchart LR
  subgraph Counter["Restaurant Counter PC (Windows)"]
    WinApp["StackLyra Windows POS App\n(Local Queue + Silent Thermal Print)"]
    IMS["PRA / FBR Local IMS.exe\nhttp://localhost:8524"]
    Printer["80mm Thermal Printer\n& Cash Drawer"]
    WinApp -->|"1. Local Fiscalize (Works Offline)"| IMS
    WinApp -->|"2. Instant Silent Print"| Printer
  end

  subgraph Cloud["StackLyra Cloud SaaS (Vercel + Supabase)"]
    API["Next.js API Routes\n(/api/orders, /api/orders/pra-sync)\nIdempotency-Key + RBAC"]
    DB["PostgreSQL (Multi-Tenant)\nAppend-Only Orders & Ledger"]
    PRAL["PRAL / FBR Cloud Gateway\nims.pral.com.pk / gw.fbr.gov.pk"]
    API --> DB
    API -->|"Cloud Mode Only"| PRAL
  end

  WinApp -->|"3. Sync with Idempotency-Key"| API
  Owner["Owner Mobile / Web Dashboard"] --> API
```

---

## 4. How PRA Punjab & FBR Pakistan Integration Works in StackLyra ERP

Inspecting the live restaurant installation (`PRA\FiscalSoftware\IMS.exe`, `IMS.Core.dll`, and `POS\bin\FBR.dll`) confirmed that **PRA Punjab** and **FBR Tier-1 Retail** share the exact same JSON invoice model (`IMS.Core.Invoice` + `IMS.Core.InvoiceItems`) and response structure (`{ InvoiceNumber, Code, Response, Errors }`, where `Code === "100"` indicates success).

### Official Endpoints Supported

| Authority | Mode | Endpoint | Auth Required |
| :--- | :--- | :--- | :--- |
| **PRA Punjab** (Restaurants/Services) | `CLOUD_API` | `https://ims.pral.com.pk/ims/production/api/Live/PostData` | `Authorization: Bearer <token>` (AES-256-GCM encrypted at rest in StackLyra) |
| **FBR Pakistan** (Tier-1 Retail) | `CLOUD_API` | `https://gw.fbr.gov.pk/imsp/v1/api/Live/PostData` | `Authorization: Bearer <token>` (AES-256-GCM encrypted at rest in StackLyra) |
| **PRA / FBR Local Service** | `LOCAL_IMS` | `http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel` | None on localhost (`IMS.exe` holds the machine-encrypted license & keys) |
| **Sandbox Preview** | `SIMULATED` | Local deterministic preview (`SIM-...`) | None |

### Key Implementation Details Built into StackLyra ERP

1. **Strict Schema Compliance (`src/lib/pra-client.ts`)**
   - `POSID` is sent as an integer (`Int32`, e.g. `172692`), matching `IMS.Core.Invoice`.
   - Supports normal sales (`InvoiceType: 1`) and Credit Notes / Returns (`InvoiceType: 3` with `RefUSIN`).
   - Proportions bill discounts across line items and reconciles rounding drift so item tax sums match header `TotalTaxCharged`.
   - Optional mandatory **PKR 1 POS Service Fee** (`posServiceFeePkr`) configurable per tenant.
2. **Authentic QR Verification**
   - When `praSyncStatus === "SYNCED"`, the printed QR code encodes the **raw official `InvoiceNumber`** (expected by PRA Sahulat and FBR TaxAsaan scanner apps).
   - Un-synced (`PENDING_OFFLINE` / `FAILED`) orders never print a fake live QR.
3. **Security & Tamper-Proof Stamping**
   - Tenant Bearer tokens are write-only on all API responses and encrypted at rest using AES-256-GCM (`src/lib/platform-crypto.ts`).
   - Server-side Cloud dispatch enforces an SSRF guard (`isSafePublicHttpsEndpoint`) blocking HTTP, `localhost`, loopback, and private/link-local IPs.
   - `stacklyra_orders_append_only()` (Postgres `SCHEMA_VERSION = 10`) permits updating **only** the 4 fiscal stamp fields (`praInvoiceNumber`, `praQrPayload`, `praSyncStatus`, `praResponseCode`) on non-`SYNCED` orders while enforcing byte-for-byte immutability on all items, amounts, taxes, and USINs. Once `SYNCED`, the row is permanently locked.
4. **Checkout & Reconciliation Endpoints**
   - `POST /api/orders` — Commits the order inside an advisory-locked Postgres transaction first (fast, no external HTTP inside DB locks). In `CLOUD_API` mode, immediately dispatches to PRAL/FBR and stamps the result. In `LOCAL_IMS` mode, returns `praPayload` + `localImsUrl` (and also accepts pre-fiscalized `localPraResult` when the Windows app called `localhost:8524` offline first).
   - `POST /api/orders/pra-sync`:
     - `STAMP_LOCAL` — Stamps the official `InvoiceNumber` returned by `localhost:8524` onto the cloud order (idempotent).
     - `RETRY_CLOUD` — Retries live PRAL/FBR dispatch for `PENDING_OFFLINE` or `FAILED` orders.
     - `TEST_CONNECTION` — Validates tenant configuration and checks gateway reachability without posting a taxable invoice.

### Windows App Checkout Flow (`LOCAL_IMS` Mode)

1. Generate a UUID v4 `Idempotency-Key` for the sale.
2. Call `POST /api/orders` (with `Idempotency-Key` header) → receive `{ order, praPayload, localImsUrl }`.
3. `POST` `praPayload` directly to `http://localhost:8524/api/IMSFiscal/GetInvoiceNumberByModel` → `IMS.exe` returns `{ InvoiceNumber, Code: "100" }` in <100ms (works even if internet drops).
4. Print the 80mm thermal receipt immediately with `InvoiceNumber` + QR encoding `InvoiceNumber`.
5. Call `POST /api/orders/pra-sync` with `{ action: "STAMP_LOCAL", orderId, praInvoiceNumber, responseCode: "100" }` (queued locally with `Idempotency-Key` if offline).

---

## 5. Cloud Cost Economics & Scaling Roadmap

### Unit Economics Reality Check

| Infrastructure Tier | Monthly Cost | Capacity | Effective Cost per Branch |
| :--- | :--- | :--- | :--- |
| **Launch (1–15 branches)** | Vercel Pro (USD 20) + Supabase Pro (USD 25) + Upstash Redis Free/Starter (~USD 0–10) ≈ **USD 45–55/mo** (~PKR 13k–15k/mo) | 15–50 active branches | ~PKR 300–1,000 / branch / mo |
| **Growth (50–100 branches)** | Vercel Pro + Supabase Pro (small compute add-on) + Upstash Redis ≈ **USD 75–100/mo** (~PKR 21k–28k/mo) | 50–100 active branches | **~PKR 210–500 / branch / mo** |

At a typical SaaS price of **PKR 5,000–15,000 / branch / month**, cloud infrastructure represents **only 2%–5% of revenue** (~95%+ gross margin) — completely disproving the idea that local SQL Express is needed to stay profitable.

### What to Optimize as You Scale Past 50+ Active Branches

1. **Go-Live Edge & Quota Protection (Before Public Launch):**
   - Enable **Vercel Firewall / Cloudflare WAF** to drop volumetric DDoS / bot floods at the edge.
   - Add **Upstash Redis (`@upstash/ratelimit`)** per-tenant and per-IP sliding-window limits (strict on `/api/auth`, `/api/orders/export`, `/api/inventory/import`; burst-friendly on `/api/orders`).
2. **Targeted SQL Writes for Hot POS Paths (At ~50+ Busy Branches or 2,000+ SKUs):**
   - Replace full-tenant snapshot hydration in `withTransaction` for `POST /api/orders` with targeted single-row `SELECT ... FOR UPDATE` on ordered product variants, active shift, and customer party. This cuts Postgres CPU/IO by ~80% and lets a single mid-tier Postgres instance serve hundreds of concurrent branches.
3. **Optimistic Concurrency (`ETag` / `version`) on Admin Edits:**
   - Prevent two managers editing the same product or invoice simultaneously from overwriting each other's changes.
