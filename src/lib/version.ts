import packageJson from "../../package.json";

export interface SocialLinkItem {
  id: "github" | "linkedin" | "x" | "instagram";
  label: string;
  handle: string;
  href: string;
  isConfigured: boolean;
}

export interface ReleaseNoteItem {
  version: string;
  stage: string;
  summary: string;
  highlights: string[];
}

/** Single source of truth derived from package.json ("0.5.0" pre-production baseline). */
export const ERP_VERSION = packageJson.version;
export const ERP_VERSION_TAG = `v${ERP_VERSION}`;
export const ERP_RELEASE_STAGE = "Release Candidate";

export const ERP_AUTHOR = {
  name: "Saad",
  role: "Owner, Creator & Lead Engineer",
  tagline: "Designed & Engineered by Saad",
};

export const ERP_SOCIAL_LINKS: SocialLinkItem[] = [
  {
    id: "github",
    label: "GitHub",
    handle: "@saadzulfiqar55",
    href: "https://github.com/saadzulfiqar55",
    isConfigured: true,
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    handle: "LinkedIn Home",
    href: "https://www.linkedin.com",
    isConfigured: false,
  },
  {
    id: "x",
    label: "X (Twitter)",
    handle: "X Home",
    href: "https://x.com",
    isConfigured: false,
  },
  {
    id: "instagram",
    label: "Instagram",
    handle: "Instagram Home",
    href: "https://www.instagram.com",
    isConfigured: false,
  },
];

export const ERP_VERSION_POLICY = {
  minorStep: "+0.0.1",
  majorStep: "+0.1.0",
  baseline: "v0.5.0",
  note: "Pre-1.0 versioning while undergoing real-world validation: +0.0.1 for patches/minor updates (0.5.0 → 0.5.1), +0.1.0 for major milestones (0.5.x → 0.6.0), reserving v1.0.0 for verified live production.",
};

export const ERP_RELEASES: ReleaseNoteItem[] = [
  {
    version: "v0.9.1",
    stage: ERP_RELEASE_STAGE,
    summary:
      "Multi-tenant PRA/FBR fiscal integration, universal API idempotency, P0 financial & offline-queue hardening, high-speed 4-column POS terminal, and Material 3 design-system polish.",
    highlights: [
      "Universal Idempotency-Key + canonical SHA-256 fingerprint mismatch protection (409) across all mutating APIs, plus coalesced 5s /api/health caching",
      "Multi-tenant PRA Punjab & FBR Pakistan e-IMS support (Cloud PRAL/FBR HTTPS, Local IMS localhost:8524 bridge, AES-256-GCM encrypted tokens, tamper-proof fiscal stamping, and /api/orders/pra-sync)",
      "Closed all v0.9.0 audit P0s: POS order void/refund (/api/orders/void + InvoiceType 3 Credit Notes), mirrored multi-line GL reversals, atomic login/2FA lockouts, trial/billing expiry enforcement, and user-bound allowlisted offline outbox with durable failed-sync review",
      "Fast 4-column POS terminal with upfront checkout panel, full-width Settings/About views, high-clarity dark mode tonal elevation, scrollbar-gutter stability, masked click-to-reveal session IDs, and CSS transition/border-radius collision fixes",
    ],
  },
  {
    version: "v0.9.0",
    stage: ERP_RELEASE_STAGE,
    summary:
      "Production-hardening Release Candidate: full security audit remediation, exact minor-unit accounting & GL persistence, real scannable PRA QR/compliance, batched PostgreSQL persistence, and CI regression tests.",
    highlights: [
      "Hardened tenant & platform security: stripped raw actor hash leaks, write-only PRA API tokens with logout cache wipe, CSRF/Origin enforcement, global CSP/HSTS via Next.js 16 proxy.ts, and webhook replay deduplication",
      "Fixed financial & POS integrity: exact paisa/cent minor-unit arithmetic & reversals, authoritative catalog pricing, credit limit & tender validation, persisted POS double-entry + COGS journals, and append-only order triggers",
      "Upgraded PRA, Dashboard & ERP workflows: real ISO/IEC 18004 receipt QR codes, dark-mode thermal print fix, SQL date-windowed Dashboard ranges, per-variant stock/WAC, shift Z-Report closing, and real invoice CSV export",
      "Scaled persistence & operations: 100-row batched PostgreSQL upserts, unique/lookup indexes, /api/health endpoint, and 44-assertion automated regression suite (npm test)",
    ],
  },
  {
    version: "v0.7.0",
    stage: "Pre-Production Beta",
    summary:
      "Multi-Tenant SaaS & Supabase PostgreSQL + Drizzle ORM milestone: organization onboarding, tenant-isolated JWT sessions, plan entitlements, and billing webhooks for erp.stacklyra.com.",
    highlights: [
      "Migrated data layer to multi-tenant Supabase PostgreSQL (Pooler :6543) + Drizzle ORM with per-tenant transaction scoping",
      "Added self-serve SaaS workspace onboarding, Starter/Growth/Enterprise plan quotas, and signed billing webhooks",
      "Enforced strict session-derived tenantId across all entities, document counters, fiscal periods, and API routes",
      "Tenant-namespaced browser IndexedDB & localStorage crash-safe outbox plus configurable domain/CORS env support",
    ],
  },
  {
    version: "v0.6.0",
    stage: ERP_RELEASE_STAGE,
    summary:
      "Crash-safe durability milestone: zero-data-loss persistence across sudden system crashes, power turnoffs, and network drops.",
    highlights: [
      "Server atomic write-temp + fsyncSync + .bak auto-recovery preventing truncated JSON on power loss",
      "Non-destructive MongoDB bulkWrite upserts + atomic snapshot commit before pruning stale docs",
      "IndexedDB + localStorage dual write-ahead outbox for POS checkouts, invoices, menu, and stock",
      "Automatic active POS cart & invoice draft recovery across sudden browser kills or PC restarts",
    ],
  },
  {
    version: "v0.5.3",
    stage: ERP_RELEASE_STAGE,
    summary:
      "Instant optimistic CRUD, offline queue resilience, clean POS cart, separated Menu vs Material Stock, and dynamic Tables/Servers & Staff management.",
    highlights: [
      "Emptied default POS cart & added live Add/Remove controls for dining tables and servers",
      "Separated Restaurant Menu (stock-free) from Material Stock CRUD in Inventory",
      "Added People, Staff & Floor Team workspace for Manager/Cashier PIN profiles and servers",
      "Added 15s server warm-cache, minimal Mongo sync sections, localStorage cache & offline sync queue",
    ],
  },
  {
    version: "v0.5.2",
    stage: ERP_RELEASE_STAGE,
    summary:
      "Production clean slate: removed single-session lock, removed all demo entries, and unified brand icon with stacklyra.com.",
    highlights: [
      "Removed single-session terminal lock for concurrent multi-terminal JWT sign-ins",
      "Purged all demo accounts, mock dashboard revenue, and seed business entries",
      "Integrated the StackLyra origami bird mark from stacklyra.com inside the M3 squircle",
    ],
  },
  {
    version: "v0.5.1",
    stage: ERP_RELEASE_STAGE,
    summary:
      "Rebranded platform to StackLyra ERP with the squircle-enclosed Spark Crest identity.",
    highlights: [
      "Renamed workspace titles, shell branding, metadata, and docs to StackLyra ERP",
      "Retained the squircle-enclosed S Spark Crest favicon and StackLyraLogo component",
    ],
  },
  {
    version: "v0.5.0",
    stage: ERP_RELEASE_STAGE,
    summary:
      "Initial pre-production ERP identity refresh, Spark Crest branding, hardened Super Admin auth, and modular system architecture.",
    highlights: [
      "Rebranded workspace & metadata with custom squircle Spark Crest SVG icon",
      "Added shared pre-hydration splash (WorkspaceSplash + src/app/loading.tsx)",
      "Salted scrypt Super Admin auth, HS256 JWT single-session lock, and 13-permission RBAC",
      "Isolated MongoDB Atlas adapter (albarka_erp) with atomic transactional rollback",
      "Dedicated About hub with live version badge and creator social links",
    ],
  },
];
