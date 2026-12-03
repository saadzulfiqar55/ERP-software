# StackLyra ERP v0.9.0: Code Audit

- **Date:** 2026-12-04
- **Code audited:** branch `talha` at commit `3773b9e` (after a fresh pull from `main`)
- **Replaces:** `PRODUCTION_READINESS_AUDIT.md`, which describes v0.7.0 and is now mostly out of date (see section 8)

## 1. How this audit was done, and its limits

- Four parallel reviews read the code: auth and platform admin, data layer and tenancy, financial logic, and frontend and configuration.
- The audit was read-only. The app was not run, no database was contacted, and nothing was exploited or load tested.
- Every finding below comes from reading the code path. The "Checked" column says who confirmed it:
  - **Twice** means a reviewer reported it and the lead auditor then re-read the cited lines and confirmed it.
  - **Once** means one reviewer traced it and it was not re-checked.
  - **Plausible** means the code path exists but the effect depends on data size, deployment settings or request volume that were not measured.
- Dependency security advisories were not checked, because that needs network access.
- Some UI files were only scanned, not read line by line (section 9).

## 2. Verdict

The version file calls this a Release Candidate. **It is not ready for paying customers who rely on it for money and tax records.**

The security foundations improved a lot since v0.7.0, and no cross-tenant data leak or SQL injection was found. The remaining problems are mostly about financial correctness:

- Receipts show a PRA invoice number and QR code, but nothing is ever sent to PRA.
- A sale can be recorded twice, and a recorded sale cannot be voided.
- An offline sale can be dropped after the customer has paid.
- Reversing a voucher posts the wrong accounting entry.
- Trials and billing periods never expire.

Findings by priority: 9 are P0, 21 are P1 and 23 are P2.

## 3. What improved since v0.7.0

| Earlier problem | Status now |
| :--- | :--- |
| Sessions could not be revoked | Fixed. Sessions are database rows, checked on each request and revoked on logout, password reset, user removal and workspace pause. |
| Staff list readable without login | Fixed. Unauthenticated `GET /api/state` returns only `{authenticated:false}`. |
| Platform admin tied to one tenant user | Mostly fixed. Platform admins are a separate table with opaque sessions and 2FA. One bootstrap gap remains (P0-7). |
| Tenant admins could upgrade their own plan | Fixed. The tenant-side endpoint always returns 403. |
| Billing webhook replay | Fixed. Events are de-duplicated by event ID. |
| Login lockout only in memory | Partly fixed. A per-account lockout is stored in the database, but it can be raced (P0-6). |
| Staff PINs stored in plain text | Fixed. PINs are hashed and never returned. New staff get passwords of 8 or more characters. |
| No row-level security | Partly fixed. RLS is enabled but has no policies (P1-3). |
| No tests, no health endpoint | Partly fixed. A unit test script and `/api/health` exist. There is still no CI. |
| MongoDB dead code, old `middleware.ts` | Fixed. Both are gone; `src/proxy.ts` is in place. |

## 4. P0 findings: fix before real customers use it

### P0-1. PRA fiscalization never happens, but receipts present sales as PRA invoices
- **Where:** `src/lib/pra-client.ts:157-183`, `src/modules/pos/pos.service.ts:292-298`, `src/components/ReceiptModal.tsx:267-276`
- **Problem:** `dispatchPRAInvoice`, the only function that would call PRA, has no caller. Each sale gets a locally made `SIM-…` or `PENDING-…` number and a locally built `e.pra.punjab.gov.pk/verify` QR code.
- **Effect:** The printed receipt shows a PRA invoice number and "Verify invoice online" for an invoice PRA has never received. With live mode on, every order stays `PENDING_OFFLINE` forever, and the append-only trigger on orders would block updating it anyway.
- **Checked:** Twice.

### P0-2. A POS sale can be recorded twice
- **Where:** `src/components/shell/AlbarkaMaterial3ERP.tsx:1201, 1228, 1283-1287, 503-508`; `src/core/idempotency/index.ts:38-58`
- **Problem:** The live checkout sends its idempotency key in the request body (`pos-sale-…`). The outbox copy of the same sale is replayed with a different key in the header (`q-ord-…`). The server prefers the header, so it sees two different requests.
- **Effect:** If the server saves the sale but the response is lost, the outbox replays it and creates a second order, a second stock deduction and a second khata debit.
- **Checked:** Twice.

### P0-3. A POS sale cannot be voided or refunded
- **Where:** `src/core/auth/permissions.ts:18`, `src/lib/postgres.ts:557-571`
- **Problem:** The `pos:sale:void` permission is defined but nothing uses it. Orders are append-only, and no route reverses a sale's stock, ledger entry or shift total.
- **Effect:** A duplicate sale (P0-2) or a mistyped quantity stays in revenue, stock and tax permanently. Quantity has no upper limit, so one typing mistake can distort the books badly.
- **Checked:** Twice.

### P0-4. An offline sale that the server rejects is silently dropped
- **Where:** `src/components/shell/AlbarkaMaterial3ERP.tsx:521-528, 536`
- **Problem:** On replay, any rejection other than 401 or a 5xx removes the entry from the queue. The only trace is a message shown for a few seconds.
- **Effect:** The customer has paid and holds a printed receipt, but the sale is not in the books and there is no record of what was dropped.
- **Checked:** Twice.

### P0-5. The offline queue is replayed as whoever signs in next
- **Where:** `src/components/shell/AlbarkaMaterial3ERP.tsx:487-552`, `src/lib/crash-safe-store.ts:177-217`
- **Problem:** Queue entries are stored in the browser with no user ID and no integrity check. Replay sends each entry's stored URL, method and body with no allowlist. The queue survives logout.
- **Effect:** On a shared terminal, a cashier can add an entry that creates an admin user. It is sent with the owner's session when the owner next signs in. Even without tampering, a cashier's queued sale is replayed with the next user's permissions and recorded under their name.
- **Checked:** Twice.

### P0-6. The login lockout can be bypassed by sending guesses at the same time
- **Where:** `src/app/api/auth/route.ts:373-472`
- **Problem:** The lock is checked before the password is verified, and the failure is recorded afterwards. Requests sent together all pass the check.
- **Effect:** An attacker who knows a workspace and username can test many passwords in one burst. Old staff profiles that still log in with a 4-digit PIN can have all 10,000 values tried at once.
- **Checked:** Twice.

### P0-7. The first platform-admin login is weakly protected
- **Where:** `src/app/api/platform/auth/route.ts:91, 142-168`
- **Problem:** Until the first platform admin exists, the flagship owner's password can be guessed at the platform login. The only limit is an in-memory count of 20 tries per IP per server instance. `GET /api/platform/auth` tells anyone that setup is still pending.
- **Effect:** Whoever succeeds first becomes platform admin, enrols their own 2FA, and can reset the owner password of every workspace.
- **Action:** Confirm that production has already completed the first platform login. If it has, this gap is closed there.
- **Checked:** Twice.

### P0-8. Reversing a multi-line voucher posts the wrong journal
- **Where:** `src/modules/accounting/accounting.service.ts:234-245`, default lines at `:94-125`
- **Problem:** A reversal is always a two-line entry between the party and cash. It is not the mirror of the original journal.
- **Effect:** Reversing a khata credit sale is recorded as if the customer paid. Revenue, GST payable, cost of goods and stock stay unchanged, and cash is overstated. Reversing a goods-receipt voucher has the same kind of error on the supplier side.
- **Checked:** Twice.

### P0-9. Trials and billing periods never expire
- **Where:** `src/core/saas/entitlements.ts:119-134`, `src/core/saas/provision.ts:73-79`
- **Problem:** Only the statuses paused, deleted and suspended block writes. Nothing reads the trial end date or the paid-through date, and nothing moves an expired trial to suspended. Sign-up also accepts the plan the caller asks for.
- **Effect:** A trial workspace on the enterprise plan works indefinitely without paying. Public sign-up is off unless `ALLOW_SELF_SIGNUP=true`.
- **Checked:** Twice.

## 5. P1 findings: fix before wider rollout

| ID | Area | Where | Problem and effect | Checked |
| :--- | :--- | :--- | :--- | :--- |
| P1-1 | Inventory | `inventory.service.ts:209-222`, shell `1686-1710` | Editing a product replaces the whole record with the browser's copy. If stock changed since the dialog opened, the old stock and cost are written back. Stock edits made this way are not audited. | Twice |
| P1-2 | Invoices | `api/invoices/route.ts:115-145, 208-226` | `CREATE` trusts the client's amount and does not recompute it from the lines. `DUPLICATE` stores the client's object as sent and needs only cashier permission. `MARK_PAID` and `VOID` post nothing to the ledger. | Twice (DUPLICATE), Once (rest) |
| P1-3 | Tenancy | `postgres.ts:531-549, 664` | Row-level security is enabled with no policies, and the app connects as the table owner, which RLS does not restrict. Isolation still depends on every query filtering by tenant. The Settings screen (shell `5343-5351`) says the database enforces it. | Twice |
| P1-4 | Access | `api/orders/route.ts:32`, `api/summary/route.ts:15`, `state-scoper.ts:129-131` | Any signed-in user can list every order with costs and customer phone numbers, and read revenue totals. `GET /api/state` spreads the whole tenant state, so a cashier receives purchase orders, supplier costs, shifts and PRA settings. | Twice |
| P1-5 | Scaling | `db.ts:469-505`, `postgres.ts:1029-1045` | Every write loads all users, products, invoices, parties, shifts and purchase orders while holding the tenant lock. Product records can embed images of up to 320,000 characters. A tenant with many images may see checkouts time out. | Plausible |
| P1-6 | Billing | `api/saas/webhooks/billing/route.ts:123-196` | Each signed event rebuilds the subscription from scratch. An event with no `event` field activates the tenant, a missing billing cycle turns annual into monthly, and a late "payment failed" event can mark a paid tenant past due. | Once |
| P1-7 | Shifts | `pos.service.ts:356-379`, `api/state/route.ts:480-507` | Any cashier can close any shift. Cash sales made while no shift is open are counted in no shift. | Once |
| P1-8 | Shifts | `pos.service.ts:184-191, 362-364` | Cash tendered has no upper limit. A very large value makes the shift's cash total gain zero for that sale. | Once |
| P1-9 | Auth | `api/auth/route.ts:400-414`, `core/platform/index.ts:162-175` | Anyone can lock any account, including the platform admin, with five wrong passwords every 15 minutes. The "locked" message also reveals which usernames exist. | Once |
| P1-10 | Auth | `api/auth/route.ts:464-468`, `api/users/route.ts:107-148` | Old staff profiles still log in with a 4-digit PIN over the public login. Even without the race in P0-6, the lockout allows about 480 guesses a day. | Once |
| P1-11 | Auth | `api/platform/auth/route.ts:175-177, 207-208` | The same check-then-record race applies to platform password and 2FA code checks. | Once |
| P1-12 | Privacy | shell `656-670, 866-868`, `crash-safe-store.ts:177-183` | Orders, customer phone numbers and tax IDs stay in browser storage after the tab closes or the session expires. The next person at the terminal can read them. | Once |
| P1-13 | Offline | shell `536, 566, 1237`, `InvoicesView.tsx:121-140` | The offline queue is rewritten from stale copies in several places, so entries added in between are lost. Invoice changes bypass the queue's state entirely. | Once |
| P1-14 | Stock | `api/state/route.ts:335, 351-357, 567-569` | Material stock edits can zero a quantity when a field is omitted, store an invalid number, or set stock to the reorder target with no purchase. None are audited. | Once |
| P1-15 | Ledger | `api/ledger/route.ts:172-191, 322-324` | A party's opening balance is written with no ledger voucher. Manual vouchers accept a client-chosen voucher number with no uniqueness check, so numbers can duplicate. | Once |
| P1-16 | Tax | `pos.service.ts:148`, `tax-calculator.ts:63-66` | A retail item sold for cash is taxed at the retail rate but stored with the cash rate. The PRA payload then shows the wrong rate on the line. | Once |
| P1-17 | Ledger | `accounting.service.ts:24` | Fiscal periods use the UTC month. Sales between 00:00 and 05:00 Pakistan time on the 1st fall in the previous month, and fail if that month is locked. | Once |
| P1-18 | Credit | `pos.service.ts:166` | A credit limit of 0 means unlimited credit, so setting 0 to stop credit has the opposite effect. | Once |
| P1-19 | Import | `bulk-import.ts:353`, `api/inventory/import/route.ts:217-243` | Re-importing a price list with no cost column replaces real costs with 60% of price, and removes variants missing from the file. Updating existing products is the default. | Once |
| P1-20 | Deploy | `postgres.ts:605-647` | Schema changes run inside the first user request after a deploy. On a large database, or one with duplicate invoice numbers, that request could fail on every cold start. | Plausible |
| P1-21 | Sign-up | `api/saas/onboarding/route.ts:77-155` | When public sign-up is enabled, there is no rate limit, CAPTCHA or email check. Scripts can create unlimited workspaces and take any name. | Once |

## 6. P2 findings: lower risk or housekeeping

| ID | Where | Problem | Checked |
| :--- | :--- | :--- | :--- |
| P2-1 | `api/auth/route.ts:246-293` | A tenant session can be refreshed forever, with no maximum lifetime. | Once |
| P2-2 | `api/users/route.ts:83, 248` | Staff cannot change their own password, so the owner knows every staff password. | Once |
| P2-3 | `api/users/route.ts:486-506` | Session revocation after a password reset runs after the commit and is skipped on an idempotent retry. | Once |
| P2-4 | `api/platform/auth/route.ts:264-289` | 2FA and current-password checks inside a signed-in platform session are not rate limited. | Once |
| P2-5 | `src/proxy.ts:4-18` | The content security policy allows inline scripts and connections to any HTTPS host. | Once |
| P2-6 | `src/lib/config.ts:42-115` | Any `*.stacklyra.com` origin is trusted for credentialed requests. This is risky if a shared cookie domain is configured. | Plausible |
| P2-7 | `api/platform/tenants/route.ts:170-211` | Editing the plan of a paused workspace makes it active when resumed, even if it was suspended before. | Once |
| P2-8 | `api/auth/route.ts:589-592` and other routes | Raw error messages are returned to callers. | Once |
| P2-9 | `api/platform/auth/route.ts:153-180`, `api/auth/route.ts:439` | Failed logins can flood the platform audit log. Tenant session logs keep only 30 entries, and two events in the same millisecond overwrite each other. | Once |
| P2-10 | `postgres.ts:393-475` | Append-only triggers do not block `TRUNCATE`, and the app's database role owns the tables and can drop the triggers. | Once |
| P2-11 | `db.ts:589-649` | Tenant ID and slug share one lookup. Two sign-ups at the same moment with related names can create an ambiguous pair. | Once |
| P2-12 | `purchasing.service.ts:412-428`, `inventory.service.ts:119-152` | Variant stock and product stock can disagree after a goods receipt. | Once |
| P2-13 | `pos.service.ts:115-218` | POS accepts unlimited quantity and item count and unchecked text fields. The idempotency key is optional. | Once |
| P2-14 | `pos.service.ts:324` and `accounting.service.ts:90` | A fully discounted sale posts no ledger entry. Cash uses two different account codes. | Once |
| P2-15 | `pra-client.ts:131-134` | The PRA payload totals do not add up when a service charge applies. | Plausible |
| P2-16 | `purchasing.service.ts:375-378` | Goods-receipt cost comes from the client with no tolerance against the purchase order price. | Once |
| P2-17 | `api/state/route.ts:440`, `pos.service.ts:358-359` | Only one shift can be open per tenant, but POS matches shifts by branch. | Once |
| P2-18 | `InvoicesView.tsx:361-467` | Invoice creation shows "sent to email" at once, but nothing sends email and a server rejection is not rolled back. Several controls do nothing. | Once |
| P2-19 | shell `886-897, 1339-1550` | Logout fails silently when offline. Several ledger actions have no failure path, and posting a voucher has no double-click protection. | Once |
| P2-20 | shell `1656`, `pos.service.ts:147` | Product cost defaults to 60% of price in three places, and the product form has no cost field. | Once |
| P2-21 | shell `1182`, `InvoicesView.tsx:608`, `src/lib/format.ts` | The POS screen handles money as floating-point rupees. The ledger core uses integer paisa correctly. | Once |
| P2-22 | `.env.example:7, 14` | The example file contains what looks like a real Supabase project reference and the default admin username. | Once |
| P2-23 | `src/app` | There is no `error.tsx`, so one render error blanks the whole app. Navigation is not in the URL, so refresh loses the page. | Once |

## 7. Maintainability and operations

- **One 5,583-line UI component.** `AlbarkaMaterial3ERP.tsx` holds about 100 state hooks, ten modules, the offline queue and about 35 inline fetch calls. Several findings above (P0-2, P0-4, P1-13, P2-19) come from this structure. Extracting the offline queue and a shared API client is the most valuable refactor.
- **No lint, type-check script, UI tests or CI.** `npm test` runs one unit script. The data-layer test script is not wired in. The version notes mention "CI regression tests", but there is no CI configuration.
- **No error monitoring.**
- **Unused code.** `drizzle-orm` and `src/lib/drizzle/schema.ts` are not used by any query, and the schema does not match the real tables. The shell contains dead handlers, including the hidden MongoDB settings tab and the old subscription-upgrade call.
- **No runtime validation of request bodies.** Bodies are cast to TypeScript types instead of being checked.
- **Local setup note.** After this pull, `node_modules` is missing `qrcode`, `@types/qrcode` and `@vercel/analytics`. Run `npm install` before building.

## 8. Documentation that no longer matches the code

- **`README.md`** still describes the MongoDB version: MongoDB stack and environment variables, a local JSON fallback, `src/middleware.ts`, PIN-selector login, Roboto fonts and 13 permissions. The directory map omits the platform admin, SaaS, purchasing, import, summary, audit and health routes.
- **`PRODUCTION_READINESS_AUDIT.md`** is titled v0.7.0. Most of its P0 items are fixed (section 3). Two items are still accurate: the unused Drizzle layer, and invoice totals taken from the client.
- **`src/lib/version.ts`** claims CI tests and exact paisa arithmetic throughout. The second is true for the ledger, not for POS totals.

## 9. What was done well

- **POS checkout is decided by the server.** Prices, tax, totals, change and cashier name are recomputed. Client totals are ignored.
- **No client-supplied dates.** Fiscal locks cannot be bypassed by backdating.
- **Journals are balanced** and checked on every posting, in integer paisa.
- **Tenant scoping.** Every tenant query read filters on tenant ID with bound parameters. The tenant always comes from the verified session.
- **No SQL injection found.** Table and column names come only from code constants.
- **Locking is correct** for the Supabase transaction pooler, with timeouts.
- **Idempotency** is checked and stored in the same locked transaction, with a payload fingerprint.
- **Double application is blocked** for reversals and goods receipts.
- **Passwords and tokens.** scrypt with salts, constant-time comparison, JWT algorithm pinned, production fails closed on a weak secret, and roles are always re-read from the database.
- **Platform admin plane.** Separate accounts, hashed opaque tokens, idle and absolute expiry, encrypted 2FA secrets and single-use codes.
- **No XSS sink, open redirect or client-side secret was found.** Exports guard against spreadsheet formula injection.
- **`PurchasingView.tsx` is the model to copy** for the rest of the UI: one request helper, timeouts, busy flags and proper idempotency keys.

## 10. Coverage gaps

- Not read line by line: `PlatformAdminApp.tsx`, `WorkspacesPanel.tsx`, the lower part of `PurchasingView.tsx`, parts of `DashboardView.tsx`, `CommandPalette.tsx` and `BulkImportDialog.tsx`, and the small UI primitives. These were scanned for risky patterns only.
- Not done: running the app, load testing, penetration testing, checking dependency advisories, and reviewing the production configuration (environment variables, Supabase roles, Vercel settings).
- PRA's own rules were not consulted.

## 11. Suggested order of work

1. **Stop wrong receipts.** Label receipts as not fiscalized until PRA is really called, then build the PRA call with a retry queue (P0-1).
2. **Make sales safe.** Use one idempotency key for the live request and the queue (P0-2), keep rejected offline sales in a visible failed list (P0-4), and add a proper void and refund that reverses stock and ledger (P0-3).
3. **Fix reversals** to mirror the original journal lines (P0-8).
4. **Secure the offline queue.** Bind entries to a user, allowlist endpoints, and clear the queue and cache on logout (P0-5, P1-12, P1-13).
5. **Fix login.** Record the failure and re-check the lock in one transaction before verifying, remove 4-digit PIN login, and close the platform bootstrap gap (P0-6, P0-7, P1-9 to P1-11).
6. **Enforce billing.** Check trial and period end dates on writes, and fix the webhook to update, not rebuild, the subscription (P0-9, P1-6).
7. **Tighten access and data.** Add permission checks to order and summary reads, stop spreading the whole state, make product edits field-by-field, and make invoices server-computed (P1-1, P1-2, P1-4).
8. **Add real RLS policies** with a non-owner database role, or remove the claim from the UI (P1-3).
9. **Plan for scale.** Move images out of product records and stop loading whole collections on every write (P1-5, P1-20).
10. **Add tests and CI** covering each fix above, then split the shell component.
