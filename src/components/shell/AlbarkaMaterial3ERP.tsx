"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  BarChart3,
  Barcode,
  Bell,
  BookOpen,
  Calculator,
  Camera,
  CheckCircle2,
  Database,
  Download,
  FileText,
  Flame,
  HelpCircle,
  ImageIcon,
  Info,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  ActiveSession,
  BusinessSegment,
  CartItem,
  CashierShift,
  FiscalPeriod,
  ImmutableAuditLog,
  LedgerEntry,
  MongoDBConfig,
  Order,
  OrderType,
  PartyAccount,
  PartyType,
  PaymentMethod,
  KitchenStation,
  PRAConfig,
  Product,
  ProductVariant,
  SessionAuditLog,
  SubscriptionPlanId,
  TenantOrganization,
  UserProfile,
  UserRole,
} from "@/lib/types";
import { SAAS_PLANS } from "@/core/saas/entitlements";
import {
  defaultCloudEndpointForAuthority,
  LOCAL_IMS_ENDPOINT,
  PRA_CLOUD_ENDPOINT,
  resolveFiscalAuthority,
  resolveFiscalMode,
} from "@/lib/pra-client";
import { calculateSalesTax } from "@/lib/tax-calculator";
import {
  ERP_BRAND_CONFIG,
  ERP_NAVIGATION_ITEMS,
  ERPNavKey,
} from "@/lib/nav";
import { hasGranularPermission } from "@/core/auth/permissions";
import {
  Avatar,
  Button,
  Card,
  Dialog,
  CompactField,
  CompactSelect,
  EmptyState,
  ExtendedFab,
  FilterChip,
  NavItem,
  OutlinedTextField,
  PageHeader,
  ProgressBar,
  SearchBar,
  SegmentedButton,
  Snackbar,
  StatusChip,
  Switch,
  ThemeSelector,
  ThemeToggle,
  useThemePreference,
} from "@/components/ui/m3";
import type {
  ERPInvoice,
  StockLevelMonitorItem,
  WaitingTaskItem,
} from "@/lib/mock/erp-data";
import type { TenantSummary } from "@/lib/postgres";
import DishVisual from "@/components/DishVisual";
import { WorkspaceSplash } from "@/components/shell/WorkspaceSplash";
import { BrandMark } from "@/components/ui/BrandMark";
import { BusinessBrandingCard } from "@/components/settings/BusinessBrandingCard";
import { TenantThemeColorsCard } from "@/components/settings/TenantThemeColorsCard";
import {
  applyTenantThemeColors,
  clearTenantThemeColors,
} from "@/lib/theme-colors";
import {
  BulkImportDialog,
  type BulkImportResult,
} from "@/components/inventory/BulkImportDialog";
import { guessStation } from "@/modules/inventory/bulk-import";
import { KITCHEN_STATION_OPTIONS, kitchenStationLabel } from "@/lib/kitchen-stations";
import {
  VariantsEditor,
  validateVariants,
  type VariantDraft,
} from "@/components/inventory/VariantsEditor";
import { GettingStarted } from "@/components/dashboard/GettingStarted";
import { PurchasingView } from "@/components/purchasing/PurchasingView";
import { SignedInDevices } from "@/components/shell/SignedInDevices";


function formatPriceRange(variants: { price: number }[]): string {
  if (variants.length === 0) return "—";
  const prices = variants.map((v) => v.price);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  return lo === hi
    ? `PKR ${lo.toLocaleString()}`
    : `PKR ${lo.toLocaleString()} – ${hi.toLocaleString()}`;
}
import { ERP_VERSION_TAG } from "@/lib/version";
import {
  clearDurableSnapshot,
  clearTenantCrashStore,
  FailedQueuedMutation,
  getTenantScopedKey,
  isAllowedOutboxEntry,
  POS_DRAFT_KEY,
  PosDraftSnapshot,
  QueuedMutation,
  readDurableOutboxAsync,
  readDurableSnapshotAsync,
  readFailedSyncQueueAsync,
  readSyncJson,
  WORKSPACE_CACHE_KEY,
  writeDurableOutbox,
  writeDurableSnapshot,
  writeFailedSyncQueue,
} from "@/lib/crash-safe-store";

const DashboardView = dynamic(
  () => import("@/components/dashboard/DashboardView"),
  { ssr: false }
);
const InvoicesView = dynamic(
  () => import("@/components/invoices/InvoicesView"),
  { ssr: false }
);
const AboutView = dynamic(
  () => import("@/components/about/AboutView"),
  { ssr: false }
);
const CommandPalette = dynamic(
  () => import("@/components/shell/CommandPalette"),
  { ssr: false }
);
const ReceiptModal = dynamic(() => import("@/components/ReceiptModal"), {
  ssr: false,
});
const AuthScreen = dynamic(() => import("@/components/AuthScreen"), {
  ssr: false,
});

const EMPTY_PRA_CONFIG: PRAConfig = {
  restaurantName: "StackLyra Workspace",
  branchName: "",
  ntn: "",
  strn: "",
  posId: "",
  imsEndpointUrl: PRA_CLOUD_ENDPOINT,
  localImsUrl: LOCAL_IMS_ENDPOINT,
  fiscalAuthority: "PRA_PUNJAB",
  integrationMode: "SIMULATED",
  posServiceFeePkr: 0,
  apiToken: "",
  cashTaxRate: 16,
  cardTaxRate: 5,
  retailTaxRate: 18,
  serviceChargePercent: 5,
  praLiveMode: false,
};

const QUICK_CHEF_NOTES = [
  "Desi Ghee",
  "Less Spicy",
  "Black Pepper",
  "Extra Gravy",
  "Well Done BBQ",
  "Garlic Tarka",
];

export default function HomePage() {
  return <AlbarkaMaterial3ERP defaultNav="dashboard" />;
}

export function AlbarkaMaterial3ERP({
  defaultNav = "dashboard",
  defaultInvoiceMode = "LIST",
}: {
  defaultNav?: ERPNavKey;
  defaultInvoiceMode?: "LIST" | "NEW";
}) {
  // Authentication & Multi-Tenant SaaS Session State (loaded strictly from /api/state & /api/auth)
  const [tenant, setTenant] = useState<TenantOrganization | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeSession, setActiveSession] = useState<ActiveSession | null>(null);
  const [sessionAuditLogs, setSessionAuditLogs] = useState<SessionAuditLog[]>([]);
  const [authChecking, setAuthChecking] = useState<boolean>(true);

  // Material 3 App Shell State
  const [activeNav, setActiveNav] = useState<ERPNavKey>(defaultNav);
  const [invoiceViewKey, setInvoiceViewKey] = useState<"LIST" | "NEW">(
    defaultInvoiceMode
  );
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [createMenuOpen, setCreateMenuOpen] = useState<boolean>(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [snackbarMessage, setSnackbarMessage] = useState<string>("");

  const [settingsSubTab, setSettingsSubTab] = useState<
    | "SAAS_SUBSCRIPTION"
    | "PRA_INTEGRATION"
    | "TAX_RULES"
    | "SESSION_JWT_MANAGER"
    | "MONGODB_DATABASE"
    | "RESTAURANT_PROFILES"
    | "ERP_AUDIT_COMPLIANCE"
    | "APPEARANCE"
    | "BUSINESS_PROFILE"
  >("SAAS_SUBSCRIPTION");

  // Persistent App Data State (hydrated from DB via /api/state)
  const [praConfig, setPraConfig] = useState<PRAConfig>(EMPTY_PRA_CONFIG);
  const [mongoConfig, setMongoConfig] = useState<MongoDBConfig>({
    enabled: false,
    uri: "",
    dbName: "postgres (Supabase Pooler :6543)",
    lastStatus: "Loading Supabase PostgreSQL status…",
  });
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [erpInvoices, setErpInvoices] = useState<ERPInvoice[]>([]);
  const [parties, setParties] = useState<PartyAccount[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [waitingTasks, setWaitingTasks] = useState<WaitingTaskItem[]>([]);
  const [stockMonitor, setStockMonitor] = useState<StockLevelMonitorItem[]>([]);
  const [importKind, setImportKind] = useState<null | "products" | "stock">(null);
  const [staffSessionCounts, setStaffSessionCounts] = useState<Record<string, number>>({});
  const [passwordResetFor, setPasswordResetFor] = useState<null | { id: string; name: string }>(null);
  const [passwordResetValue, setPasswordResetValue] = useState("");
  const [passwordResetBusy, setPasswordResetBusy] = useState(false);
  const [newPurchaseOrderSignal, setNewPurchaseOrderSignal] = useState(0);
  const [openPurchaseOrders, setOpenPurchaseOrders] = useState<number | undefined>(undefined);
  const [pendingConfirm, setPendingConfirm] = useState<null | {
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  }>(null);
  const [restaurantTables, setRestaurantTables] = useState<string[]>([]);
  const [servers, setServers] = useState<string[]>([]);
  const [immutableAuditLogs, setImmutableAuditLogs] = useState<
    ImmutableAuditLog[]
  >([]);
  // Server-computed totals and counts; lists above only hold the newest rows + loaded pages.
  const [summary, setSummary] = useState<TenantSummary | null>(null);
  const [loadingMore, setLoadingMore] = useState<null | "orders" | "ledger" | "audit">(null);
  const [cashierShifts, setCashierShifts] = useState<CashierShift[]>([]);
  const [fiscalPeriods, setFiscalPeriods] = useState<FiscalPeriod[]>([]);
  const [countedCashInput, setCountedCashInput] = useState<string>("");
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [syncQueue, setSyncQueue] = useState<QueuedMutation[]>([]);
  const [syncingQueue, setSyncingQueue] = useState<boolean>(false);

  // POS Filters & Search
  const [segmentFilter, setSegmentFilter] = useState<"ALL" | BusinessSegment>(
    "ALL"
  );
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [barcodeInput, setBarcodeInput] = useState<string>("");

  // Active Order State (Clean Empty Cart & Dynamic Floor Lists)
  const [orderType, setOrderType] = useState<OrderType>("DINE_IN");
  const [tableNumber, setTableNumber] = useState<string>("");
  const [waiterName, setWaiterName] = useState<string>("");
  const [manageFloorOpen, setManageFloorOpen] = useState<boolean>(false);
  const [checkoutOptionsOpen, setCheckoutOptionsOpen] = useState<boolean>(false);
  const [showSessionId, setShowSessionId] = useState<boolean>(false);

  // Sales Register Search, Date & Status Filters (server-backed via GET /api/orders)
  const [salesSearch, setSalesSearch] = useState<string>("");
  const [salesDateRange, setSalesDateRange] = useState<
    "ALL" | "TODAY" | "7D" | "30D" | "CUSTOM"
  >("ALL");
  const [salesFromDate, setSalesFromDate] = useState<string>("");
  const [salesToDate, setSalesToDate] = useState<string>("");
  const [salesStatusFilter, setSalesStatusFilter] = useState<
    "ALL" | "CONFIRMED" | "VOIDED" | "PRA_PENDING"
  >("ALL");
  const [salesFilteredItems, setSalesFilteredItems] = useState<Order[] | null>(
    null
  );
  const [salesFilteredCursor, setSalesFilteredCursor] = useState<string | null>(
    null
  );
  const [salesFilterLoading, setSalesFilterLoading] = useState<boolean>(false);
  const [newTableInput, setNewTableInput] = useState<string>("");
  const [newServerInput, setNewServerInput] = useState<string>("");
  const [customerName, setCustomerName] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>("");
  const [buyerNtnCnic, setBuyerNtnCnic] = useState<string>("");
  const [selectedKhataId, setSelectedKhataId] = useState<string>("");
  const [cart, setCart] = useState<CartItem[]>([]);

  // Billing & Tax Controls
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [includeServiceCharge, setIncludeServiceCharge] = useState<boolean>(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [splitCashRatio, setSplitCashRatio] = useState<number>(0.5);
  const [cashTendered, setCashTendered] = useState<string>("");
  const [activeReceiptOrder, setActiveReceiptOrder] = useState<Order | null>(
    null
  );
  const [submittingOrder, setSubmittingOrder] = useState<boolean>(false);
  const [praTesting, setPraTesting] = useState<boolean>(false);
  const [praTestChecks, setPraTestChecks] = useState<
    Array<{ label: string; ok: boolean; detail: string }> | null
  >(null);
  const [retryingPraOrderId, setRetryingPraOrderId] = useState<string | null>(null);
  const [voidingOrderId, setVoidingOrderId] = useState<string | null>(null);
  const [failedSyncQueue, setFailedSyncQueue] = useState<FailedQueuedMutation[]>([]);

  // Standalone Sales Tax Calculator & Shift Float state
  const [openingFloatInput, setOpeningFloatInput] = useState<string>("0");
  const [calcAmount, setCalcAmount] = useState<number>(5000);
  const [calcTaxMode, setCalcTaxMode] = useState<"EXCLUSIVE" | "INCLUSIVE">(
    "EXCLUSIVE"
  );
  const [calcDiscount, setCalcDiscount] = useState<number>(0);

  // Ledger / Khata Form State
  const [ledgerPartyFilter, setLedgerPartyFilter] = useState<"ALL" | PartyType>(
    "ALL"
  );
  const [selectedPartyId, setSelectedPartyId] = useState<string>("");
  const [voucherType, setVoucherType] = useState<
    | "CUSTOMER_RECEIPT"
    | "SUPPLIER_BILL"
    | "SUPPLIER_PAYMENT"
    | "EXPENSE_VOUCHER"
  >("CUSTOMER_RECEIPT");
  const [voucherAmount, setVoucherAmount] = useState<string>("");
  const [voucherDesc, setVoucherDesc] = useState<string>("");
  const [voucherMode] = useState<"CASH" | "BANK_TRANSFER" | "CARD">("CASH");

  // New / Edit Party Form
  const [editingPartyId, setEditingPartyId] = useState<string | null>(null);
  const [newPartyName, setNewPartyName] = useState<string>("");
  const [newPartyType, setNewPartyType] = useState<PartyType>("CUSTOMER");
  const [newPartyPhone, setNewPartyPhone] = useState<string>("");
  const [newPartyOpening, setNewPartyOpening] = useState<string>("0");

  // Edit Ledger Voucher Entry State
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editEntryVoucherNo, setEditEntryVoucherNo] = useState<string>("");
  const [editEntryDesc, setEditEntryDesc] = useState<string>("");
  const [editEntryDebit, setEditEntryDebit] = useState<string>("0");
  const [editEntryCredit, setEditEntryCredit] = useState<string>("0");

  // New / Edit Product Form
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  // Separated Menu vs Material Stock state
  const [inventoryTab, setInventoryTab] = useState<"MENU" | "STOCK">("MENU");
  const [newProdName, setNewProdName] = useState<string>("");
  const [newProdCode, setNewProdCode] = useState<string>("");
  const [newProdCategory, setNewProdCategory] =
    useState<string>("Main Course");
  const [newProdVariants, setNewProdVariants] = useState<VariantDraft[]>([{ name: "Regular", price: "" }]);
  /** "AUTO" = pick the kitchen section from the category. */
  const [newProdStation, setNewProdStation] = useState<KitchenStation | "AUTO">("AUTO");
  const [newProdImageUrl, setNewProdImageUrl] = useState<string>("");

  // Material Stock CRUD Form State
  const [editingStockId, setEditingStockId] = useState<string | null>(null);
  const [newStockName, setNewStockName] = useState<string>("");
  const [newStockSku, setNewStockSku] = useState<string>("");
  const [newStockQty, setNewStockQty] = useState<string>("0");
  const [newStockTarget, setNewStockTarget] = useState<string>("25");
  const [newStockUnit, setNewStockUnit] = useState<string>("Kg");

  // Super Admin Staff Profile Management Form
  const [newProfileName, setNewProfileName] = useState<string>("");
  const [newProfileUsername, setNewProfileUsername] = useState<string>("");
  const [newProfileRole, setNewProfileRole] = useState<UserRole>("CASHIER");
  const [newProfileTitle, setNewProfileTitle] = useState<string>("");
  const [newProfileEmail, setNewProfileEmail] = useState<string>("");
  const [newProfilePin, setNewProfilePin] = useState<string>("");
  const [newProfilePassword, setNewProfilePassword] = useState<string>("");
  const [savingProfile, setSavingProfile] = useState<boolean>(false);

  // Super Admin Password Rotation State
  const [currentAdminPassword, setCurrentAdminPassword] = useState<string>("");
  const [nextAdminPassword, setNextAdminPassword] = useState<string>("");
  const [confirmAdminPassword, setConfirmAdminPassword] = useState<string>("");
  const [savingAdminPassword, setSavingAdminPassword] = useState<boolean>(false);

  const { resolvedTheme } = useThemePreference();

  // Apply the signed-in tenant's custom Main / Secondary / Tertiary brand palette
  // dynamically across both Light and Dark modes, and clear on sign-out.
  useEffect(() => {
    if (currentUser && tenant?.branding?.themeColors) {
      applyTenantThemeColors(tenant.branding.themeColors, resolvedTheme);
    } else {
      clearTenantThemeColors();
    }
  }, [currentUser, tenant?.branding?.themeColors, resolvedTheme]);

  // Global Ctrl+K shortcut to open Command Palette
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const activeTenantId = currentUser?.tenantId || tenant?.id || "";
  const activeTenantIdRef = useRef<string>(activeTenantId);
  activeTenantIdRef.current = activeTenantId;
  const currentUserIdRef = useRef<string>(currentUser?.id || "");
  currentUserIdRef.current = currentUser?.id || "";
  const syncQueueRef = useRef<QueuedMutation[]>(syncQueue);
  syncQueueRef.current = syncQueue;
  const failedSyncQueueRef = useRef<FailedQueuedMutation[]>(failedSyncQueue);
  failedSyncQueueRef.current = failedSyncQueue;
  const syncingQueueRef = useRef<boolean>(syncingQueue);
  syncingQueueRef.current = syncingQueue;

  const scopedWorkspaceCacheKey = getTenantScopedKey(
    WORKSPACE_CACHE_KEY,
    activeTenantId
  );
  const scopedPosDraftKey = getTenantScopedKey(POS_DRAFT_KEY, activeTenantId);

  function saveWorkspaceCache(
    partial: Record<string, unknown>,
    explicitTenantId?: string
  ) {
    const tid = explicitTenantId || activeTenantIdRef.current;
    if (!tid) return;
    const key = getTenantScopedKey(WORKSPACE_CACHE_KEY, tid);
    const prev = readSyncJson<Record<string, unknown>>(key) || {};
    const sanitizedPartial = { ...partial };
    // Never persist raw PRA API bearer tokens to browser storage (P0-3).
    if (
      sanitizedPartial.praConfig &&
      typeof sanitizedPartial.praConfig === "object"
    ) {
      sanitizedPartial.praConfig = {
        ...(sanitizedPartial.praConfig as Record<string, unknown>),
        apiToken: "",
      };
    }
    writeDurableSnapshot(key, { ...prev, ...sanitizedPartial });
  }

  function persistSyncQueue(next: QueuedMutation[], explicitTenantId?: string) {
    syncQueueRef.current = next;
    setSyncQueue(next);
    const tid = explicitTenantId || activeTenantIdRef.current;
    if (tid) {
      writeDurableOutbox(next, tid);
    }
  }

  function persistFailedSyncQueue(next: FailedQueuedMutation[], explicitTenantId?: string) {
    failedSyncQueueRef.current = next;
    setFailedSyncQueue(next);
    const tid = explicitTenantId || activeTenantIdRef.current;
    if (tid) {
      writeFailedSyncQueue(next, tid);
    }
  }

  // Continuously checkpoint active POS order to IndexedDB + localStorage scoped by tenantId
  useEffect(() => {
    if (authChecking || !currentUser) return;
    if (
      cart.length === 0 &&
      !customerName &&
      !customerPhone &&
      discountAmount === 0
    ) {
      clearDurableSnapshot(scopedPosDraftKey);
      return;
    }
    const draft: PosDraftSnapshot = {
      tenantId: activeTenantId,
      cart,
      orderType,
      tableNumber,
      waiterName,
      customerName,
      customerPhone,
      selectedKhataId,
      discountAmount,
      paymentMethod,
      splitCashRatio,
      cashTendered,
      updatedAt: new Date().toISOString(),
    };
    writeDurableSnapshot(scopedPosDraftKey, draft);
  }, [
    authChecking,
    currentUser,
    activeTenantId,
    scopedPosDraftKey,
    cart,
    orderType,
    tableNumber,
    waiterName,
    customerName,
    customerPhone,
    selectedKhataId,
    discountAmount,
    paymentMethod,
    splitCashRatio,
    cashTendered,
  ]);

  async function flushSyncQueue(overrideQueue?: QueuedMutation[]) {
    const queueToRun = overrideQueue ?? syncQueueRef.current;
    const activeUserId = currentUserIdRef.current;
    if (queueToRun.length === 0 || syncingQueueRef.current || !activeUserId) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    syncingQueueRef.current = true;
    setSyncingQueue(true);
    const remaining: QueuedMutation[] = [];
    const newlyFailed: FailedQueuedMutation[] = [];
    let syncedCount = 0;
    let skippedOtherUserCount = 0;
    let lastRejectionMsg = "";
    let authExpired = false;

    for (let i = 0; i < queueToRun.length; i++) {
      const item = queueToRun[i];

      // P0-5: Enforce strict endpoint/method allowlist so tampered browser storage cannot hit /api/users etc.
      if (!isAllowedOutboxEntry(item)) {
        newlyFailed.push({
          ...item,
          failedAt: new Date().toISOString(),
          error: `Blocked disallowed offline endpoint (${item.method} ${item.url}).`,
        });
        continue;
      }

      // P0-5: Never replay an offline mutation under a different signed-in user's session.
      if (!item.userId) {
        newlyFailed.push({
          ...item,
          failedAt: new Date().toISOString(),
          error: "Missing original operator ID. Verify before re-entering.",
        });
        continue;
      }
      if (item.userId !== activeUserId) {
        skippedOtherUserCount++;
        remaining.push(item);
        continue;
      }

      try {
        const res = await fetch(item.url, {
          method: item.method,
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": item.id,
          },
          body: JSON.stringify(item.payload),
        });
        if (res.status === 401) {
          // Keep offline changes queued until user signs back in (never drop on expired session).
          authExpired = true;
          remaining.push(...queueToRun.slice(i));
          break;
        }
        if (!res.ok && res.status >= 500) {
          remaining.push(...queueToRun.slice(i));
          break;
        }
        if (!res.ok) {
          // P0-4: Never silently drop rejected offline sales — move to durable Failed Sync review queue.
          const errData = await res.json().catch(() => ({}));
          lastRejectionMsg =
            (errData as { error?: string }).error ||
            `${item.label || "Offline change"} was rejected (HTTP ${res.status}).`;
          newlyFailed.push({
            ...item,
            failedAt: new Date().toISOString(),
            error: lastRejectionMsg,
            httpStatus: res.status,
          });
          continue;
        }
        syncedCount++;
      } catch {
        remaining.push(...queueToRun.slice(i));
        break;
      }
    }

    // Merge any new entries added while flush was in-flight (P1-13)
    const processedIds = new Set(queueToRun.map((q) => q.id));
    const addedDuringFlush = syncQueueRef.current.filter((q) => !processedIds.has(q.id));
    persistSyncQueue([...remaining, ...addedDuringFlush]);

    if (newlyFailed.length > 0) {
      persistFailedSyncQueue([...newlyFailed, ...failedSyncQueueRef.current]);
    }

    syncingQueueRef.current = false;
    setSyncingQueue(false);
    if (authExpired) {
      notifySaved("Session expired — sign in again to sync pending offline changes.");
    } else if (newlyFailed.length > 0) {
      notifySaved(
        `${newlyFailed.length} offline change(s) need review: ${lastRejectionMsg}${
          syncedCount > 0 ? ` (${syncedCount} synced)` : ""
        }`
      );
      if (syncedCount > 0) void fetchScopedState();
    } else if (syncedCount > 0 && remaining.length === 0) {
      notifySaved(`Synced ${syncedCount} offline change(s) to cloud.`);
      void fetchScopedState();
    } else if (skippedOtherUserCount > 0 && syncedCount === 0) {
      notifySaved(
        `${skippedOtherUserCount} queued offline item(s) belong to another staff user and remain paused.`
      );
    }
  }

  async function sendFastStateMutation(
    payload: Record<string, unknown>
  ): Promise<{ ok: boolean; queued: boolean; data?: Record<string, unknown>; error?: string }> {
    const idemKey = `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const entry: QueuedMutation = {
        id: idemKey,
        tenantId: activeTenantIdRef.current || undefined,
        userId: currentUserIdRef.current || undefined,
        userName: currentUser?.name,
        url: "/api/state",
        method: "PUT",
        payload,
        createdAt: new Date().toISOString(),
      };
      persistSyncQueue([...syncQueueRef.current, entry]);
      return { ok: true, queued: true };
    }

    try {
      const res = await fetch("/api/state", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
      });
      // The server answered, so this is not an offline case: never queue it for replay (a
      // gateway timeout page can arrive after the change was already committed).
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          queued: false,
          error:
            data.error ||
            (res.status >= 502 && res.status <= 504
              ? "The server didn't answer in time. Refresh to check whether the change was saved before trying again."
              : `Save failed (error ${res.status}).`),
        };
      }
      if (data.immutableAuditLogs) setImmutableAuditLogs(data.immutableAuditLogs);
      return { ok: true, queued: false, data };
    } catch (err) {
      if (err instanceof DOMException && err.name === "TimeoutError") {
        return {
          ok: false,
          queued: false,
          error:
            "The server took too long to answer. Refresh to check whether the change was saved before trying again.",
        };
      }
      const entry: QueuedMutation = {
        id: idemKey,
        tenantId: activeTenantIdRef.current || undefined,
        userId: currentUserIdRef.current || undefined,
        userName: currentUser?.name,
        url: "/api/state",
        method: "PUT",
        payload,
        createdAt: new Date().toISOString(),
      };
      persistSyncQueue([...syncQueueRef.current, entry]);
      return { ok: true, queued: true };
    }
  }

  async function fetchScopedState() {
    const stateRes = await fetch("/api/state", {
      signal: AbortSignal.timeout(30_000),
    });
    if (!stateRes.ok) return;
    const data = await stateRes.json();
    if (data.tenant) setTenant(data.tenant);
    if (data.praConfig) setPraConfig(data.praConfig);
    if (data.mongoConfig) setMongoConfig(data.mongoConfig);
    setProducts(data.products || []);
    setOrders(data.orders || []);
    if (data.erpInvoices) setErpInvoices(data.erpInvoices);
    const nextParties: PartyAccount[] = data.parties || [];
    setParties(nextParties);
    const firstCustomer = nextParties.find((p) => p.type === "CUSTOMER");
    if (firstCustomer?.id) {
      setSelectedKhataId((prev) => prev || firstCustomer.id);
    }
    if (nextParties[0]?.id) {
      setSelectedPartyId((prev) => prev || nextParties[0].id);
    }
    setLedger(data.ledger || []);
    if (data.users) setUsers(data.users);
    if (data.waitingTasks) setWaitingTasks(data.waitingTasks);
    if (data.stockMonitor) setStockMonitor(data.stockMonitor);
    const nextTables: string[] = data.restaurantTables || [];
    const nextServers: string[] = data.servers || [];
    setRestaurantTables(nextTables);
    setServers(nextServers);
    setTableNumber((prev) =>
      prev && nextTables.includes(prev) ? prev : nextTables[0] || ""
    );
    setWaiterName((prev) =>
      prev && nextServers.includes(prev) ? prev : nextServers[0] || ""
    );
    setImmutableAuditLogs(data.immutableAuditLogs || []);
    if (data.cashierShifts) setCashierShifts(data.cashierShifts);
    if (data.fiscalPeriods) setFiscalPeriods(data.fiscalPeriods);

    const tid = data.tenant?.id || activeTenantId;
    saveWorkspaceCache(
      {
        tenant: data.tenant,
        praConfig: data.praConfig,
        products: data.products || [],
        orders: data.orders || [],
        erpInvoices: data.erpInvoices || [],
        waitingTasks: data.waitingTasks || [],
        stockMonitor: data.stockMonitor || [],
        restaurantTables: nextTables,
        servers: nextServers,
      },
      tid
    );
  }

  async function handleUpdateSubscriptionPlan(
    planId: SubscriptionPlanId,
    targetTenantId?: string,
    status?: "TRIALING" | "ACTIVE" | "PAST_DUE" | "SUSPENDED"
  ) {
    try {
      const res = await fetch("/api/saas/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_SUBSCRIPTION",
          planId,
          targetTenantId,
          status,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notifySaved(data.error || "Could not update subscription plan.");
        return;
      }
      if (data.tenant && (!targetTenantId || targetTenantId === tenant?.id)) {
        setTenant(data.tenant);
      }
      notifySaved(
        `Updated SaaS plan to ${SAAS_PLANS[planId]?.name || planId} (${
          status || "ACTIVE"
        }).`
      );
      void fetchScopedState();
    } catch {
      notifySaved("Network error while updating SaaS plan.");
    }
  }

  async function hydrateTenantLocalCrashStore(tid: string) {
    const tCacheKey = getTenantScopedKey(WORKSPACE_CACHE_KEY, tid);
    const tDraftKey = getTenantScopedKey(POS_DRAFT_KEY, tid);
    let restoredCartCount = 0;

    try {
      const c = readSyncJson<Record<string, unknown>>(tCacheKey);
      if (c) {
        if (c.praConfig) setPraConfig(c.praConfig as PRAConfig);
        if (Array.isArray(c.products)) setProducts(c.products as Product[]);
        if (Array.isArray(c.orders)) setOrders(c.orders as Order[]);
        if (Array.isArray(c.erpInvoices))
          setErpInvoices(c.erpInvoices as ERPInvoice[]);
        if (Array.isArray(c.waitingTasks))
          setWaitingTasks(c.waitingTasks as WaitingTaskItem[]);
        if (Array.isArray(c.stockMonitor))
          setStockMonitor(c.stockMonitor as StockLevelMonitorItem[]);
      }

      const draft =
        readSyncJson<PosDraftSnapshot>(tDraftKey) ||
        (await readDurableSnapshotAsync<PosDraftSnapshot>(tDraftKey));
      if (draft && Array.isArray(draft.cart) && draft.cart.length > 0) {
        setCart(draft.cart);
        if (draft.orderType) setOrderType(draft.orderType);
        if (draft.tableNumber) setTableNumber(draft.tableNumber);
        if (draft.waiterName) setWaiterName(draft.waiterName);
        if (draft.customerName) setCustomerName(draft.customerName);
        if (draft.customerPhone) setCustomerPhone(draft.customerPhone);
        if (draft.selectedKhataId) setSelectedKhataId(draft.selectedKhataId);
        if (typeof draft.discountAmount === "number")
          setDiscountAmount(draft.discountAmount);
        if (draft.paymentMethod) setPaymentMethod(draft.paymentMethod);
        if (typeof draft.splitCashRatio === "number")
          setSplitCashRatio(draft.splitCashRatio);
        if (draft.cashTendered) setCashTendered(draft.cashTendered);
        restoredCartCount = draft.cart.length;
      } else {
        setCart([]);
      }
    } catch {
      // Ignore corrupt cache
    }

    if (restoredCartCount > 0) {
      notifySaved(
        `Recovered unfinished POS order (${restoredCartCount} item${
          restoredCartCount > 1 ? "s" : ""
        }) from previous session.`
      );
    }

    const durableOutbox = await readDurableOutboxAsync(tid);
    const durableFailed = await readFailedSyncQueueAsync(tid);
    setSyncQueue(durableOutbox);
    syncQueueRef.current = durableOutbox;
    setFailedSyncQueue(durableFailed);
    failedSyncQueueRef.current = durableFailed;
    if (
      durableOutbox.length > 0 &&
      currentUserIdRef.current &&
      (typeof navigator === "undefined" || navigator.onLine)
    ) {
      void flushSyncQueue(durableOutbox);
    }
  }

  // Hydrate instant local cache, restore crash-recovered POS drafts & outbox, monitor connectivity, and verify JWT session on mount
  useEffect(() => {
    if (typeof navigator !== "undefined") {
      setIsOnline(navigator.onLine);
    }
    const handleOnline = () => {
      setIsOnline(true);
      void flushSyncQueue();
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    async function initApp() {
      // The session check alone decides what to show. Workspace data loads alongside it and
      // fills in (the offline cache is already on screen), so a slow data load can never hold
      // the app on the "verifying" screen.
      const stateLoad = fetchScopedState().catch(() => undefined);
      try {
        const authRes = await fetch("/api/auth", {
          signal: AbortSignal.timeout(20_000),
        });
        if (authRes.ok) {
          const authData = await authRes.json();
          setActiveSession(authData.activeSession || null);
          setSessionAuditLogs(authData.sessionAuditLogs || []);
          if (authData.tenant) {
            setTenant(authData.tenant);
          }
          if (authData.authenticated && authData.user) {
            setCurrentUser(authData.user);
            const tid =
              authData.tenant?.id || authData.user.tenantId || "ten-stacklyra";
            await hydrateTenantLocalCrashStore(tid);
          }
        }
      } catch {
        // Offline or timed out: the cached workspace is already hydrated.
      } finally {
        setAuthChecking(false);
      }
      await stateLoad;
    }
    initApp();

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function notifySaved(msg: string) {
    setSnackbarMessage(msg);
    setTimeout(() => setSnackbarMessage(""), 4500);
  }

  async function handleApproveTask(task: WaitingTaskItem) {
    const prevTasks = waitingTasks;
    const nextTasks = waitingTasks.map((t) =>
      t.id === task.id ? { ...t, status: "APPROVED" as const } : t
    );
    setWaitingTasks(nextTasks);
    saveWorkspaceCache({ waitingTasks: nextTasks });
    notifySaved(`Approved ${task.referenceCode} (${task.title})`);

    const res = await sendFastStateMutation({ approveTaskId: task.id });
    if (!res.ok) {
      setWaitingTasks(prevTasks);
      saveWorkspaceCache({ waitingTasks: prevTasks });
      notifySaved(res.error || "Permission denied for task approval.");
    } else if (res.queued) {
      notifySaved("Approved offline — queued for cloud sync.");
    }
  }

  async function handleReorderStock(item: StockLevelMonitorItem) {
    const prevStock = stockMonitor;
    const nextStock = stockMonitor.map((s) =>
      s.id === item.id ? { ...s, currentQty: s.reorderTarget } : s
    );
    setStockMonitor(nextStock);
    saveWorkspaceCache({ stockMonitor: nextStock });
    notifySaved(`Restocked ${item.name} to ${item.reorderTarget} ${item.unit}`);

    const res = await sendFastStateMutation({ reorderStockId: item.id });
    if (!res.ok) {
      setStockMonitor(prevStock);
      saveWorkspaceCache({ stockMonitor: prevStock });
      notifySaved(res.error || "Permission denied for stock reorder.");
    } else if (res.queued) {
      notifySaved("Restocked offline — queued for cloud sync.");
    }
  }

  /** Clears the signed-in view and removes cached tenant data from browser storage (P0-3). */
  function resetToSignedOut() {
    clearTenantCrashStore(activeTenantIdRef.current);
    clearTenantThemeColors();
    setActiveSession(null);
    setCurrentUser(null);
    setProducts([]);
    setOrders([]);
    setSalesSearch("");
    setSalesDateRange("ALL");
    setSalesFromDate("");
    setSalesToDate("");
    setSalesStatusFilter("ALL");
    setSalesFilteredItems(null);
    setSalesFilteredCursor(null);
    setErpInvoices([]);
    setLedger([]);
    setParties([]);
    setWaitingTasks([]);
    setStockMonitor([]);
    setImmutableAuditLogs([]);
    setCashierShifts([]);
    setFiscalPeriods([]);
    setPraConfig((prev) => ({ ...prev, apiToken: "", hasApiToken: false }));
    setSummary(null);
    setActiveNav("dashboard");
    void fetchScopedState();
  }

  async function handleLogoutSession() {
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "LOGOUT" }),
    });
    if (res.ok) {
      const data = await res.json();
      setSessionAuditLogs(data.sessionAuditLogs || []);
      resetToSignedOut();
    }
  }

  // If this session is ended elsewhere (signed out from another device, by the owner, or by a
  // password change), the next API call is refused with 401: confirm with the server and return
  // to the sign-in screen with an explanation instead of showing errors.
  useEffect(() => {
    if (!currentUser || typeof window === "undefined") return;
    const originalFetch = window.fetch;
    let checking = false;
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const res = await originalFetch(...args);
      const url = typeof args[0] === "string" ? args[0] : args[0] instanceof URL ? args[0].href : args[0].url;
      if (res.status === 401 && /\/api\/(?!auth|platform)/.test(url) && !checking) {
        checking = true;
        try {
          const check = await originalFetch("/api/auth");
          const data = await check.json().catch(() => ({}));
          if (check.ok && !data.authenticated) {
            resetToSignedOut();
            notifySaved("You were signed out on this device. Sign in again to continue.");
          }
        } catch {
          // Offline: leave the session as is.
        } finally {
          checking = false;
        }
      }
      return res;
    };
    return () => {
      window.fetch = originalFetch;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id]);

  async function handleRefreshSession() {
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "REFRESH_SESSION" }),
    });
    if (res.ok) {
      const data = await res.json();
      setActiveSession(data.activeSession);
      setSessionAuditLogs(data.sessionAuditLogs || []);
      notifySaved(`JWT Token Refreshed (${data.activeSession.sessionId})`);
    }
  }

  async function handleUpdateProductImage(productId: string, imageUrl: string) {
    setProducts((prev) =>
      prev.map((p) => (p.id === productId ? { ...p, imageUrl } : p))
    );

    const res = await fetch("/api/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        updateProductImage: { productId, imageUrl },
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setProducts(data.products);
      notifySaved("Menu item photo updated.");
    }
  }

  function handleNewProdImageFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setNewProdImageUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  const categories = useMemo(() => {
    const set = new Set<string>(products.map((p) => p.category));
    return ["ALL", ...Array.from(set)];
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (segmentFilter !== "ALL" && p.segment !== segmentFilter) return false;
      if (categoryFilter !== "ALL" && p.category !== categoryFilter) return false;
      if (searchQuery.trim() !== "") {
        const q = searchQuery.toLowerCase();
        return (
          p.name.toLowerCase().includes(q) ||
          p.code.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [products, segmentFilter, categoryFilter, searchQuery]);

  const liveTaxBreakdown = useMemo(() => {
    return calculateSalesTax(
      cart,
      paymentMethod,
      discountAmount,
      praConfig,
      includeServiceCharge,
      splitCashRatio
    );
  }, [
    cart,
    paymentMethod,
    discountAmount,
    praConfig,
    includeServiceCharge,
    splitCashRatio,
  ]);

  const canViewLedger = currentUser
    ? hasGranularPermission(currentUser.role, "accounting:ledger:view")
    : false;

  // All-time totals come from /api/summary; the local sum is only an offline fallback.
  const totalSalesRevenue = useMemo(
    () =>
      summary
        ? summary.orders.revenueMinor / 100
        : orders.reduce((s, o) => s + o.taxBreakdown.grandTotal, 0),
    [orders, summary]
  );
  const totalPraTaxCollected = useMemo(
    () =>
      summary
        ? summary.orders.taxMinor / 100
        : orders.reduce((s, o) => s + o.taxBreakdown.totalSalesTax, 0),
    [orders, summary]
  );
  const totalOrderCount = summary ? summary.orders.count : orders.length;
  const totalLedgerCount = summary && canViewLedger ? summary.ledgerCount : ledger.length;
  const totalAuditCount =
    summary && canViewLedger ? summary.auditCount : immutableAuditLogs.length;

  // Refresh server totals whenever the lists change (after sales, postings, reloads).
  useEffect(() => {
    if (!currentUser) return;
    const timer = setTimeout(() => {
      void fetchSummary();
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser, orders, ledger, immutableAuditLogs]);
  const totalReceivables = useMemo(
    () =>
      parties
        .filter((p) => p.type === "CUSTOMER" && p.currentBalance > 0)
        .reduce((s, p) => s + p.currentBalance, 0),
    [parties]
  );
  const totalPayables = useMemo(
    () =>
      parties
        .filter((p) => p.type === "SUPPLIER" && p.currentBalance < 0)
        .reduce((s, p) => s + Math.abs(p.currentBalance), 0),
    [parties]
  );
  const supplierCount = useMemo(
    () => parties.filter((p) => p.type === "SUPPLIER").length,
    [parties]
  );
  const pendingTasksCount = useMemo(
    () =>
      waitingTasks.filter((t) => {
        if (t.status !== "PENDING") return false;
        if (
          !canViewLedger &&
          (t.type === "OVERDUE_ALERT" || t.type === "PERIOD_CLOSE")
        ) {
          return false;
        }
        return true;
      }).length,
    [waitingTasks, canViewLedger]
  );

  const cashComparison = useMemo(
    () =>
      calculateSalesTax(
        cart,
        "CASH",
        discountAmount,
        praConfig,
        includeServiceCharge
      ),
    [cart, discountAmount, praConfig, includeServiceCharge]
  );
  const cardComparison = useMemo(
    () =>
      calculateSalesTax(
        cart,
        "CARD",
        discountAmount,
        praConfig,
        includeServiceCharge
      ),
    [cart, discountAmount, praConfig, includeServiceCharge]
  );

  function addToCart(product: Product, variant: ProductVariant) {
    setCart((prev) => {
      const existingIndex = prev.findIndex(
        (item) =>
          item.productId === product.id && item.variantId === variant.id
      );
      if (existingIndex > -1) {
        const updated = [...prev];
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: updated[existingIndex].quantity + 1,
        };
        return updated;
      }
      return [
        ...prev,
        {
          cartItemId: `${product.id}-${variant.id}-${Date.now()}`,
          productId: product.id,
          code: product.code,
          name: product.name,
          nameUrdu: "",
          segment: product.segment,
          kitchenStation: product.kitchenStation,
          variantId: variant.id,
          variantName: variant.name,
          unitPrice: variant.price,
          quantity: 1,
          taxMode: product.taxMode,
        },
      ];
    });
  }

  function handleBarcodeScan(e: React.FormEvent) {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;
    const found = products.find(
      (p) => p.code.toLowerCase() === code.toLowerCase() || p.barcode === code
    );
    if (found && found.variants.length > 0) {
      addToCart(found, found.variants[0]);
      setBarcodeInput("");
    }
  }

  function updateQuantity(cartItemId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((item) =>
          item.cartItemId === cartItemId
            ? { ...item, quantity: item.quantity + delta }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  }

  function updateItemNote(cartItemId: string, notes: string) {
    setCart((prev) =>
      prev.map((item) =>
        item.cartItemId === cartItemId ? { ...item, notes } : item
      )
    );
  }

  async function handleCheckout() {
    if (cart.length === 0 || submittingOrder) return;
    setSubmittingOrder(true);

    const grandTotal = liveTaxBreakdown.grandTotal;
    let cashPaid = 0;
    let cardPaid = 0;
    let changeReturned = 0;

    if (paymentMethod === "CASH") {
      const tendered = Number(cashTendered) || grandTotal;
      cashPaid = Math.max(tendered, grandTotal);
      changeReturned = Math.max(0, cashPaid - grandTotal);
    } else if (
      paymentMethod === "CARD" ||
      paymentMethod === "JAZZCASH_EASYPAISA"
    ) {
      cardPaid = grandTotal;
    } else if (paymentMethod === "SPLIT") {
      cashPaid = Math.round(grandTotal * splitCashRatio);
      cardPaid = grandTotal - cashPaid;
    }

    const khataParty =
      paymentMethod === "KHATA_CREDIT"
        ? parties.find((p) => p.id === selectedKhataId)
        : undefined;

    // P0-2: Single canonical idempotency key shared across live request header, body, and outbox entry
    // so a lost HTTP response followed by outbox replay NEVER creates a duplicate POS sale.
    const saleIdemKey = `pos-sale-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

    const payload = {
      idempotencyKey: saleIdemKey,
      orderType,
      tableNumber: orderType === "DINE_IN" ? tableNumber : undefined,
      waiterName: orderType === "DINE_IN" ? waiterName : undefined,
      customerName:
        khataParty?.name ||
        customerName ||
        (orderType === "DINE_IN" ? tableNumber : "Walk-in"),
      customerPhone,
      buyerNtnCnic: khataParty?.ntnOrCnic || buyerNtnCnic,
      khataAccountId:
        paymentMethod === "KHATA_CREDIT" ? selectedKhataId : undefined,
      items: cart,
      discountAmount: liveTaxBreakdown.discountAmount,
      serviceCharge: liveTaxBreakdown.serviceCharge,
      paymentMethod,
      splitCashRatio,
      cashPaid,
      cardPaid,
      changeReturned,
      taxBreakdown: liveTaxBreakdown,
      cashierName: `${currentUser?.name} (${currentUser?.role})`,
    };

    // Write-ahead outbox record BEFORE network dispatch so crashes/power-loss mid-checkout never lose the sale
    const outboxId = saleIdemKey;
    const outboxEntry: QueuedMutation = {
      id: outboxId,
      tenantId: activeTenantIdRef.current || undefined,
      userId: currentUser?.id,
      userName: currentUser?.name,
      url: "/api/orders",
      method: "POST",
      payload,
      createdAt: new Date().toISOString(),
      label: `POS Checkout (PKR ${grandTotal.toLocaleString()})`,
    };
    persistSyncQueue([...syncQueueRef.current, outboxEntry]);

    const completeOfflineSale = () => {
      const localOrder: Order = {
        id: `ord-offline-${Date.now()}`,
        idempotencyKey: saleIdemKey,
        invoiceNumber: `OFF-${Date.now().toString().slice(-6)}`,
        usin: `OFF-${Date.now().toString().slice(-6)}`,
        praInvoiceNumber: "OFFLINE-PENDING-PRA",
        praQrPayload: "",
        praSyncStatus: "PENDING_OFFLINE",
        createdAt: new Date().toISOString(),
        orderType,
        tableNumber: payload.tableNumber,
        waiterName: payload.waiterName,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        buyerNtnCnic: payload.buyerNtnCnic,
        khataAccountId: payload.khataAccountId,
        items: cart,
        discountAmount: payload.discountAmount,
        serviceCharge: payload.serviceCharge,
        paymentMethod,
        cashPaid,
        cardPaid,
        changeReturned,
        taxBreakdown: liveTaxBreakdown,
        cashierName: payload.cashierName,
      };
      const nextOrders = [localOrder, ...orders];
      setOrders(nextOrders);
      saveWorkspaceCache({ orders: nextOrders });
      setActiveReceiptOrder(localOrder);
      setCart([]);
      setDiscountAmount(0);
      setCashTendered("");
      clearDurableSnapshot(scopedPosDraftKey);
      notifySaved("Sale saved locally — queued in outbox for cloud & PRA sync.");
    };

    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        completeOfflineSale();
        return;
      }
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": saleIdemKey,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        persistSyncQueue(syncQueueRef.current.filter((q) => q.id !== outboxId));
        setOrders(data.db.orders);
        setProducts(data.db.products);
        setParties(data.db.parties);
        setLedger(data.db.ledger);
        saveWorkspaceCache({ orders: data.db.orders, products: data.db.products });
        if (data.db.immutableAuditLogs)
          setImmutableAuditLogs(data.db.immutableAuditLogs);
        if (data.db.cashierShifts) setCashierShifts(data.db.cashierShifts);
        setActiveReceiptOrder(data.order);
        setCart([]);
        setDiscountAmount(0);
        setCashTendered("");
        clearDurableSnapshot(scopedPosDraftKey);
      } else {
        // Explicit server/domain rejection (stock, locked fiscal period, auth): remove stale outbox entry
        persistSyncQueue(syncQueueRef.current.filter((q) => q.id !== outboxId));
        notifySaved(data.error || "Order rejected by domain guard.");
      }
    } catch {
      completeOfflineSale();
    } finally {
      setSubmittingOrder(false);
    }
  }

  async function handlePostVoucher(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(voucherAmount);
    if (!amount || amount <= 0 || !selectedPartyId) return;

    let debit = 0;
    let credit = 0;
    let defaultDesc = "";

    if (voucherType === "CUSTOMER_RECEIPT") {
      credit = amount;
      defaultDesc = "Payment Received from Customer (Khata Recovery)";
    } else if (voucherType === "SUPPLIER_BILL") {
      credit = amount;
      defaultDesc = "Supplier Purchase Bill / GRN Inward";
    } else if (voucherType === "SUPPLIER_PAYMENT") {
      debit = amount;
      defaultDesc = "Payout to Supplier from Cash / Bank";
    } else {
      debit = amount;
      defaultDesc = "Daily Restaurant Petty Expense Voucher";
    }

    const res = await fetch("/api/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        partyId: selectedPartyId,
        debit,
        credit,
        paymentMode: voucherMode,
        description: voucherDesc.trim() || defaultDesc,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      setParties(data.db.parties);
      setLedger(data.db.ledger);
      if (data.db.immutableAuditLogs)
        setImmutableAuditLogs(data.db.immutableAuditLogs);
      setVoucherAmount("");
      setVoucherDesc("");
      notifySaved("Ledger voucher recorded and party balance updated.");
    }
  }

  async function handleCreateParty(e: React.FormEvent) {
    e.preventDefault();
    if (!newPartyName.trim()) return;

    if (editingPartyId) {
      const existing = parties.find((p) => p.id === editingPartyId);
      if (!existing) return;
      const updatedParty: PartyAccount = {
        ...existing,
        name: newPartyName.trim(),
        type: newPartyType,
        phone: newPartyPhone.trim() || "-",
        currentBalance: Number(newPartyOpening) || 0,
      };
      const res = await fetch("/api/ledger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "EDIT_PARTY",
          party: updatedParty,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setParties(data.db.parties);
        setLedger(data.db.ledger);
        setEditingPartyId(null);
        setNewPartyName("");
        setNewPartyPhone("");
        setNewPartyOpening("0");
        notifySaved(`Updated Khata account "${updatedParty.name}".`);
      }
      return;
    }

    const res = await fetch("/api/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE_PARTY",
        name: newPartyName.trim(),
        nameUrdu: "",
        type: newPartyType,
        phone: newPartyPhone.trim(),
        openingBalance: Number(newPartyOpening) || 0,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setParties(data.db.parties);
      setSelectedPartyId(data.party.id);
      setNewPartyName("");
      setNewPartyPhone("");
      setNewPartyOpening("0");
      notifySaved(`Khata account "${data.party.name}" created.`);
    }
  }

  function startEditingParty(party: PartyAccount) {
    setEditingPartyId(party.id);
    setNewPartyName(party.name);
    setNewPartyType(party.type);
    setNewPartyPhone(party.phone === "-" ? "" : party.phone);
    setNewPartyOpening(String(party.currentBalance));
  }

  function cancelEditingParty() {
    setEditingPartyId(null);
    setNewPartyName("");
    setNewPartyPhone("");
    setNewPartyOpening("0");
  }

  async function handleDeleteParty(partyId: string, partyName: string) {
    const res = await fetch("/api/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "DELETE_PARTY",
        partyId,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setParties(data.db.parties);
      setLedger(data.db.ledger);
      if (editingPartyId === partyId) cancelEditingParty();
      notifySaved(`Archived Khata account "${partyName}".`);
    }
  }

  function startEditingEntry(entry: LedgerEntry) {
    setEditingEntryId(entry.id);
    setEditEntryVoucherNo(entry.voucherNo);
    setEditEntryDesc(entry.description);
    setEditEntryDebit(String(entry.debit));
    setEditEntryCredit(String(entry.credit));
  }

  async function handleSaveEditedEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!editingEntryId) return;
    const res = await fetch("/api/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "EDIT_ENTRY",
        entryId: editingEntryId,
        voucherNo: editEntryVoucherNo.trim(),
        description: editEntryDesc.trim(),
        debit: Number(editEntryDebit) || 0,
        credit: Number(editEntryCredit) || 0,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setParties(data.db.parties);
      setLedger(data.db.ledger);
      setEditingEntryId(null);
      notifySaved(
        `Reversed ${data.reversal?.voucherNo || "the voucher"} and posted corrected voucher ${data.corrected?.voucherNo || ""}.`
      );
    } else {
      const data = await res.json().catch(() => ({}));
      notifySaved(data.error || "Could not correct the voucher.");
    }
  }

  async function handleDeleteEntry(entryId: string, voucherNo: string) {
    const res = await fetch("/api/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "DELETE_ENTRY",
        entryId,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setParties(data.db.parties);
      setLedger(data.db.ledger);
      if (data.db.immutableAuditLogs)
        setImmutableAuditLogs(data.db.immutableAuditLogs);
      if (editingEntryId === entryId) setEditingEntryId(null);
      notifySaved(`Voided ${voucherNo} by posting reversal ${data.reversal?.voucherNo || ""}.`);
    } else {
      notifySaved(data.error || "Action blocked by Fiscal Period Lock.");
    }
  }

  async function handleReverseEntry(entryId: string, voucherNo: string) {
    const res = await fetch("/api/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "REVERSE_ENTRY",
        entryId,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setParties(data.db.parties);
      setLedger(data.db.ledger);
      if (data.db.immutableAuditLogs)
        setImmutableAuditLogs(data.db.immutableAuditLogs);
      notifySaved(`Posted reversal ${data.reversal?.voucherNo || ""} for ${voucherNo}.`);
    } else {
      notifySaved(data.error || "Reversal blocked by Fiscal Period Lock.");
    }
  }

  async function handleToggleFiscalPeriod(periodKey: string) {
    const res = await fetch("/api/ledger", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "TOGGLE_FISCAL_PERIOD",
        periodKey,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.db.fiscalPeriods) setFiscalPeriods(data.db.fiscalPeriods);
      if (data.db.immutableAuditLogs)
        setImmutableAuditLogs(data.db.immutableAuditLogs);
      notifySaved(`Updated Fiscal Period lock for ${periodKey}.`);
    }
  }

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    const openingFloatPkr = Math.max(0, Number(openingFloatInput) || 0);
    const res = await fetch("/api/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ openShift: { openingFloatPkr } }),
    });
    const data = await res.json();
    if (res.ok) {
      if (data.cashierShifts) setCashierShifts(data.cashierShifts);
      if (data.immutableAuditLogs) setImmutableAuditLogs(data.immutableAuditLogs);
      notifySaved(`Opened cashier shift with PKR ${openingFloatPkr.toLocaleString()} float.`);
    } else {
      notifySaved(data.error || "Failed to open cashier shift.");
    }
  }

  async function handleReconcileShift(e: React.FormEvent, closeShift = false) {
    e.preventDefault();
    const countedCashPkr = Number(countedCashInput);
    if (!Number.isFinite(countedCashPkr) || countedCashPkr < 0) {
      notifySaved("Enter a valid non-negative counted cash amount.");
      return;
    }

    try {
      const res = await fetch("/api/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reconcileShift: { countedCashPkr, close: closeShift },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.cashierShifts) setCashierShifts(data.cashierShifts);
        if (data.immutableAuditLogs)
          setImmutableAuditLogs(data.immutableAuditLogs);
        setCountedCashInput("");
        notifySaved(
          closeShift
            ? "Cashier shift closed (Z-Report recorded)."
            : "Cashier shift register reconciled and variance recorded."
        );
      } else {
        notifySaved(data.error || "Failed to reconcile shift.");
      }
    } catch {
      notifySaved("Network error while reconciling shift.");
    }
  }

  async function handleSavePraConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!currentUser?.permissions.canEditPraSettings) {
      notifySaved("Only Admin profile can modify PRA fiscal parameters.");
      return;
    }
    try {
      const res = await fetch("/api/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ praConfig }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setPraConfig(data.praConfig);
        setPraTestChecks(null);
        notifySaved("Fiscal e-IMS settings & GST rates saved.");
      } else {
        notifySaved(data.error || "Failed to save PRA settings.");
      }
    } catch {
      notifySaved("Network error while saving PRA settings.");
    }
  }

  async function handleTestPraConnection() {
    setPraTesting(true);
    setPraTestChecks(null);
    try {
      const res = await fetch("/api/orders/pra-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "TEST_CONNECTION" }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.checks)) {
        setPraTestChecks(data.checks);
        notifySaved(
          data.ok
            ? "Fiscal configuration & gateway reachability verified."
            : "Review the highlighted fiscal configuration items below."
        );
      } else {
        notifySaved(data.error || "Failed to test fiscal connection.");
      }
    } catch {
      notifySaved("Network error while testing fiscal connection.");
    } finally {
      setPraTesting(false);
    }
  }

  async function handleVoidOrder(ord: Order) {
    const reason = window.prompt(
      `Void & refund invoice ${ord.invoiceNumber} (PKR ${ord.taxBreakdown.grandTotal.toLocaleString()})?\nEnter a reason (restores retail stock, reverses ledger & shift totals):`,
      "Customer refund / order correction"
    );
    if (reason === null) return;
    setVoidingOrderId(ord.id);
    try {
      const idemKey = `void-${ord.id}-${Date.now()}`;
      const res = await fetch("/api/orders/void", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKey,
        },
        body: JSON.stringify({ orderId: ord.id, reason: reason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.order) {
        if (data.db) {
          setOrders(data.db.orders || []);
          setProducts(data.db.products || []);
          setParties(data.db.parties || []);
          setLedger(data.db.ledger || []);
          if (data.db.cashierShifts) setCashierShifts(data.db.cashierShifts);
          if (data.db.immutableAuditLogs) setImmutableAuditLogs(data.db.immutableAuditLogs);
        } else {
          setOrders((prev) => prev.map((o) => (o.id === data.order.id ? data.order : o)));
        }
        setSalesFilteredItems((prev) =>
          prev ? prev.map((o) => (o.id === data.order.id ? data.order : o)) : prev
        );
        notifySaved(
          `Voided ${ord.invoiceNumber} (${data.creditNoteNumber || "Credit Note"}). Stock & ledger reversed.`
        );
      } else {
        notifySaved(data.error || "Failed to void order.");
      }
    } catch {
      notifySaved("Network error while voiding order.");
    } finally {
      setVoidingOrderId(null);
    }
  }

  function handleRetryFailedSync(item: FailedQueuedMutation) {
    const remainingFailed = failedSyncQueueRef.current.filter((f) => f.id !== item.id);
    persistFailedSyncQueue(remainingFailed);
    const { failedAt: _f, error: _e, httpStatus: _s, ...requeue } = item;
    void _f;
    void _e;
    void _s;
    const nextQueue = [...syncQueueRef.current, { ...requeue, userId: currentUserIdRef.current || requeue.userId }];
    persistSyncQueue(nextQueue);
    void flushSyncQueue(nextQueue);
  }

  function handleDismissFailedSync(itemId: string) {
    persistFailedSyncQueue(failedSyncQueueRef.current.filter((f) => f.id !== itemId));
  }

  async function handleRetryPraOrder(orderId: string) {
    setRetryingPraOrderId(orderId);
    try {
      const res = await fetch("/api/orders/pra-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RETRY_CLOUD", orderId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.order) {
        setOrders((prev) =>
          prev.map((o) => (o.id === data.order.id ? data.order : o))
        );
        setSalesFilteredItems((prev) =>
          prev ? prev.map((o) => (o.id === data.order.id ? data.order : o)) : prev
        );
        if (data.order.praSyncStatus === "SYNCED") {
          notifySaved(`Fiscalized! Official # ${data.order.praInvoiceNumber}`);
        } else {
          notifySaved(
            data.fiscalResult?.errorMessage ||
              `Fiscal status: ${data.order.praSyncStatus}`
          );
        }
      } else {
        notifySaved(data.error || "Could not retry fiscal sync.");
      }
    } catch {
      notifySaved("Network error while retrying fiscal sync.");
    } finally {
      setRetryingPraOrderId(null);
    }
  }

  async function handleSaveMongoConfig(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mongoConfig }),
    });
    const data = await res.json();
    if (res.ok) {
      setMongoConfig(data.mongoConfig);
      notifySaved(data.mongoConfig.lastStatus);
    } else {
      notifySaved(data.error || "Failed to test MongoDB connection.");
    }
  }

  /** Sizes from the form, keeping ids (and recorded costs) of sizes that already existed. */
  function buildVariantsFromForm(existing?: Product): ProductVariant[] {
    const stamp = Date.now();
    return newProdVariants.map((row, i) => {
      const price = Number(row.price);
      const prior = row.id ? existing?.variants.find((v) => v.id === row.id) : undefined;
      return {
        ...(prior || {}),
        id: row.id || `v-${stamp}-${i}`,
        name: row.name.trim(),
        price,
        costPrice: prior?.costPrice || row.costPrice || Math.round(price * 0.6),
        priceMinor: Math.round(price * 100),
      };
    });
  }

  function resetProductForm() {
    setNewProdName("");
    setNewProdCode("");
    setNewProdVariants([{ name: "Regular", price: "" }]);
    setNewProdStation("AUTO");
    setNewProdImageUrl("");
  }

  async function handleAddProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!newProdName.trim()) {
      notifySaved("Enter the item name.");
      return;
    }
    const variantError = validateVariants(newProdVariants);
    if (variantError) {
      notifySaved(variantError);
      return;
    }

    if (editingProductId) {
      const existing = products.find((p) => p.id === editingProductId);
      if (!existing) return;
      // Segment, tax mode and stock on hand are kept as they were.
      const updatedProduct: Product = {
        ...existing,
        code: newProdCode.trim() || existing.code,
        name: newProdName.trim(),
        category: newProdCategory,
        kitchenStation:
          newProdStation !== "AUTO"
            ? newProdStation
            : newProdCategory === existing.category
            ? existing.kitchenStation
            : guessStation(newProdCategory, existing.segment),
        imageUrl: newProdImageUrl.trim() || undefined,
        variants: buildVariantsFromForm(existing),
      };

      const prevProducts = products;
      const nextProducts = products.map((p) =>
        p.id === updatedProduct.id ? updatedProduct : p
      );
      setProducts(nextProducts);
      saveWorkspaceCache({ products: nextProducts });
      cancelEditingProduct();
      notifySaved(`Updated "${updatedProduct.name}".`);

      const res = await sendFastStateMutation({ editProduct: updatedProduct });
      if (!res.ok) {
        setProducts(prevProducts);
        saveWorkspaceCache({ products: prevProducts });
        notifySaved(res.error || "Failed to update menu item.");
      }
      return;
    }

    const newProduct: Product = {
      id: `prod-${Date.now()}`,
      code: newProdCode.trim() || `${products.length + 101}`,
      barcode: `896100${products.length + 101}`,
      name: newProdName.trim(),
      nameUrdu: "",
      segment: "RESTAURANT",
      category: newProdCategory,
      kitchenStation:
        newProdStation !== "AUTO" ? newProdStation : guessStation(newProdCategory, "RESTAURANT"),
      taxMode: "EXCLUSIVE",
      stockQty: 0,
      unit: "Portion",
      imageUrl: newProdImageUrl.trim() || undefined,
      variants: buildVariantsFromForm(),
    };

    const prevProducts = products;
    const nextProducts = [newProduct, ...products];
    setProducts(nextProducts);
    saveWorkspaceCache({ products: nextProducts });
    resetProductForm();
    notifySaved(`Added "${newProduct.name}" to menu.`);

    const res = await sendFastStateMutation({ newProduct });
    if (!res.ok) {
      setProducts(prevProducts);
      saveWorkspaceCache({ products: prevProducts });
      notifySaved(res.error || "Failed to add menu item.");
    }
  }

  function handleBulkImported(result: BulkImportResult) {
    if (result.products) {
      setProducts(result.products);
      saveWorkspaceCache({ products: result.products });
    }
    if (result.stockMonitor) {
      setStockMonitor(result.stockMonitor);
      saveWorkspaceCache({ stockMonitor: result.stockMonitor });
    }
    notifySaved(
      `Import finished: ${result.created} added, ${result.updated} updated${
        result.skipped ? `, ${result.skipped} skipped` : ""
      }.`
    );
  }

  function startEditingProduct(product: Product) {
    setInventoryTab("MENU");
    setEditingProductId(product.id);
    setNewProdName(product.name);
    setNewProdCode(product.code);
    setNewProdCategory(product.category);
    setNewProdVariants(
      product.variants.length > 0
        ? product.variants.map((v) => ({ id: v.id, name: v.name, price: String(v.price), costPrice: v.costPrice }))
        : [{ name: "Regular", price: "" }]
    );
    setNewProdStation(product.kitchenStation || "AUTO");
    setNewProdImageUrl(product.imageUrl || "");
  }

  function cancelEditingProduct() {
    setEditingProductId(null);
    resetProductForm();
  }

  async function handleDeleteProduct(productId: string, productName: string) {
    const prevProducts = products;
    const nextProducts = products.filter((p) => p.id !== productId);
    setProducts(nextProducts);
    saveWorkspaceCache({ products: nextProducts });
    if (editingProductId === productId) cancelEditingProduct();
    notifySaved(`Removed "${productName}" from menu.`);

    const res = await sendFastStateMutation({ deleteProductId: productId });
    if (!res.ok) {
      setProducts(prevProducts);
      saveWorkspaceCache({ products: prevProducts });
      notifySaved(res.error || "Only Owner / Super Admin can archive items.");
    }
  }

  async function handleSaveStockItem(e: React.FormEvent) {
    e.preventDefault();
    if (!newStockName.trim()) return;

    const itemPayload: StockLevelMonitorItem = {
      id: editingStockId || `stk-${Date.now()}`,
      name: newStockName.trim(),
      sku: newStockSku.trim() || `MAT-${Date.now().toString().slice(-4)}`,
      currentQty: Math.max(0, Number(newStockQty) || 0),
      reorderTarget: Math.max(1, Number(newStockTarget) || 10),
      unit: newStockUnit.trim() || "Units",
    };

    const prevStock = stockMonitor;
    const isEdit = Boolean(editingStockId);
    const nextStock = isEdit
      ? stockMonitor.map((s) => (s.id === itemPayload.id ? itemPayload : s))
      : [itemPayload, ...stockMonitor];

    setStockMonitor(nextStock);
    saveWorkspaceCache({ stockMonitor: nextStock });
    setEditingStockId(null);
    setNewStockName("");
    setNewStockSku("");
    setNewStockQty("0");
    setNewStockTarget("25");
    setNewStockUnit("Kg");
    notifySaved(
      isEdit
        ? `Updated material "${itemPayload.name}".`
        : `Added material "${itemPayload.name}".`
    );

    const res = await sendFastStateMutation(
      isEdit ? { editStockItem: itemPayload } : { addStockItem: itemPayload }
    );
    if (!res.ok) {
      setStockMonitor(prevStock);
      saveWorkspaceCache({ stockMonitor: prevStock });
      notifySaved(res.error || "Failed to save material stock.");
    }
  }

  async function handleAdjustStockQty(stockId: string, delta: number) {
    const prevStock = stockMonitor;
    const nextStock = stockMonitor.map((s) =>
      s.id === stockId ? { ...s, currentQty: Math.max(0, s.currentQty + delta) } : s
    );
    setStockMonitor(nextStock);
    saveWorkspaceCache({ stockMonitor: nextStock });

    const res = await sendFastStateMutation({
      adjustStockQty: { stockId, delta },
    });
    if (!res.ok) {
      setStockMonitor(prevStock);
      saveWorkspaceCache({ stockMonitor: prevStock });
      notifySaved(res.error || "Failed to adjust stock quantity.");
    }
  }

  async function handleDeleteStockItem(stockId: string, name: string) {
    const prevStock = stockMonitor;
    const nextStock = stockMonitor.filter((s) => s.id !== stockId);
    setStockMonitor(nextStock);
    saveWorkspaceCache({ stockMonitor: nextStock });
    if (editingStockId === stockId) {
      setEditingStockId(null);
      setNewStockName("");
    }
    notifySaved(`Removed material "${name}".`);

    const res = await sendFastStateMutation({ deleteStockId: stockId });
    if (!res.ok) {
      setStockMonitor(prevStock);
      saveWorkspaceCache({ stockMonitor: prevStock });
      notifySaved(res.error || "Only Owner / Super Admin can remove material stock.");
    }
  }

  async function handleAddTable(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const trimmed = newTableInput.trim();
    if (!trimmed) return;
    if (restaurantTables.includes(trimmed)) {
      setNewTableInput("");
      return;
    }
    const prevTables = restaurantTables;
    const nextTables = [...restaurantTables, trimmed];
    setRestaurantTables(nextTables);
    setTableNumber((prev) => prev || trimmed);
    saveWorkspaceCache({ restaurantTables: nextTables });
    setNewTableInput("");
    notifySaved(`Added table "${trimmed}".`);

    const res = await sendFastStateMutation({ addTable: trimmed });
    if (!res.ok) {
      setRestaurantTables(prevTables);
      saveWorkspaceCache({ restaurantTables: prevTables });
      notifySaved(res.error || "Failed to add table.");
    }
  }

  async function handleRemoveTable(target: string) {
    const prevTables = restaurantTables;
    const nextTables = restaurantTables.filter((t) => t !== target);
    setRestaurantTables(nextTables);
    if (tableNumber === target) setTableNumber(nextTables[0] || "");
    saveWorkspaceCache({ restaurantTables: nextTables });
    notifySaved(`Removed table "${target}".`);

    const res = await sendFastStateMutation({ removeTable: target });
    if (!res.ok) {
      setRestaurantTables(prevTables);
      saveWorkspaceCache({ restaurantTables: prevTables });
      notifySaved(res.error || "Failed to remove table.");
    }
  }

  async function handleAddServer(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const trimmed = newServerInput.trim();
    if (!trimmed) return;
    if (servers.includes(trimmed)) {
      setNewServerInput("");
      return;
    }
    const prevServers = servers;
    const nextServers = [...servers, trimmed];
    setServers(nextServers);
    setWaiterName((prev) => prev || trimmed);
    saveWorkspaceCache({ servers: nextServers });
    setNewServerInput("");
    notifySaved(`Added server "${trimmed}".`);

    const res = await sendFastStateMutation({ addServer: trimmed });
    if (!res.ok) {
      setServers(prevServers);
      saveWorkspaceCache({ servers: prevServers });
      notifySaved(res.error || "Failed to add server.");
    }
  }

  async function handleRemoveServer(target: string) {
    const prevServers = servers;
    const nextServers = servers.filter((s) => s !== target);
    setServers(nextServers);
    if (waiterName === target) setWaiterName(nextServers[0] || "");
    saveWorkspaceCache({ servers: nextServers });
    notifySaved(`Removed server "${target}".`);

    const res = await sendFastStateMutation({ removeServer: target });
    if (!res.ok) {
      setServers(prevServers);
      saveWorkspaceCache({ servers: prevServers });
      notifySaved(res.error || "Failed to remove server.");
    }
  }

  async function handleCreateProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!newProfileName.trim()) {
      notifySaved("Enter their full name.");
      return;
    }
    if (!newProfileUsername.trim()) {
      notifySaved("Choose a username they'll sign in with.");
      return;
    }
    if (newProfilePassword.length < 8) {
      notifySaved("Password must be at least 8 characters.");
      return;
    }
    setSavingProfile(true);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE",
          name: newProfileName.trim(),
          username: newProfileUsername.trim(),
          role: newProfileRole,
          title: newProfileTitle.trim(),
          email: newProfileEmail.trim(),
          password: newProfilePassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notifySaved(data.error || "Failed to add profile.");
        return;
      }
      if (data.users) setUsers(data.users);
      if (data.immutableAuditLogs) setImmutableAuditLogs(data.immutableAuditLogs);
      setNewProfileName("");
      setNewProfileUsername("");
      setNewProfileTitle("");
      setNewProfileEmail("");
      setNewProfilePin("");
      setNewProfilePassword("");
      notifySaved(
        `Added ${data.user.name}. They sign in with workspace "${tenant?.slug || ""}", username "${data.user.username}" and the password you set.`
      );
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangeAdminPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!currentAdminPassword || nextAdminPassword.length < 8) {
      notifySaved("New Super Admin password must be at least 8 characters.");
      return;
    }
    if (nextAdminPassword !== confirmAdminPassword) {
      notifySaved("New password and confirmation do not match.");
      return;
    }
    setSavingAdminPassword(true);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CHANGE_PASSWORD",
          currentPassword: currentAdminPassword,
          newPassword: nextAdminPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notifySaved(data.error || "Failed to update Super Admin password.");
        return;
      }
      if (data.immutableAuditLogs) setImmutableAuditLogs(data.immutableAuditLogs);
      setCurrentAdminPassword("");
      setNextAdminPassword("");
      setConfirmAdminPassword("");
      notifySaved("Super Admin password updated securely (scrypt hash saved).");
    } finally {
      setSavingAdminPassword(false);
    }
  }

  async function loadStaffSessionCounts() {
    try {
      const res = await fetch("/api/users", { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return;
      const data = await res.json();
      if (data.sessionCounts) setStaffSessionCounts(data.sessionCounts);
    } catch {
      // Counts are informational only.
    }
  }

  async function handleResetStaffPassword(userId: string, userName: string, password: string) {
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESET_PASSWORD", userId, password }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notifySaved(data.error || "Could not set the new password.");
        return false;
      }
      if (data.users) setUsers(data.users);
      if (data.sessionCounts) setStaffSessionCounts(data.sessionCounts);
      if (data.immutableAuditLogs) setImmutableAuditLogs(data.immutableAuditLogs);
      notifySaved(`New password set for ${userName}. They've been signed out and must use it next time.`);
      return true;
    } catch {
      notifySaved("No connection. Try again.");
      return false;
    }
  }

  async function handleSignOutUser(userId: string, userName: string) {
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SIGN_OUT_USER", userId }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notifySaved(data.error || "Could not sign this person out.");
        return;
      }
      if (data.sessionCounts) setStaffSessionCounts(data.sessionCounts);
      if (data.immutableAuditLogs) setImmutableAuditLogs(data.immutableAuditLogs);
      notifySaved(
        data.signedOutSessions
          ? `Signed ${userName} out of ${data.signedOutSessions} device${data.signedOutSessions === 1 ? "" : "s"}.`
          : `${userName} wasn't signed in anywhere.`
      );
    } catch {
      notifySaved("No connection. Try again.");
    }
  }

  async function handleDeleteProfile(userId: string, userName: string) {
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "DELETE", userId }),
    });
    const data = await res.json();
    if (!res.ok) {
      notifySaved(data.error || "Failed to remove profile.");
      return;
    }
    if (data.users) setUsers(data.users);
    if (data.sessionCounts) setStaffSessionCounts(data.sessionCounts);
    if (data.immutableAuditLogs) setImmutableAuditLogs(data.immutableAuditLogs);
    notifySaved(`Removed profile "${userName}" and signed them out everywhere.`);
  }

  async function fetchSummary() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const year = new Date().getFullYear();
      const res = await fetch(
        `/api/summary?year=${year}&tz=${encodeURIComponent(tz)}`
      );
      if (res.ok) setSummary((await res.json()) as TenantSummary);
    } catch {
      // Offline: keep the last summary; totals fall back to loaded rows.
    }
  }

  function encodeListCursor(at: string, id: string): string {
    const json = JSON.stringify([at, id]);
    const b64 = btoa(unescape(encodeURIComponent(json)));
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  /** Appends the next page of orders / ledger entries / audit logs to the loaded list. */
  async function loadMoreJournal(kind: "orders" | "ledger" | "audit") {
    if (loadingMore) return;
    const list: Array<{ id: string; createdAt?: string; timestamp?: string }> =
      kind === "orders" ? orders : kind === "ledger" ? ledger : immutableAuditLogs;
    const last = list[list.length - 1];
    if (!last) return;
    const at = (kind === "audit" ? last.timestamp : last.createdAt) || "";
    const endpoint =
      kind === "orders" ? "/api/orders" : kind === "ledger" ? "/api/ledger" : "/api/audit";
    setLoadingMore(kind);
    try {
      const res = await fetch(
        `${endpoint}?limit=100&cursor=${encodeURIComponent(encodeListCursor(at, last.id))}`
      );
      const data = await res.json();
      if (!res.ok) {
        notifySaved(data.error || "Could not load more records.");
        return;
      }
      const merge = <T extends { id: string }>(prev: T[]) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...(data.items as T[]).filter((x) => !seen.has(x.id))];
      };
      if (kind === "orders") setOrders((prev) => merge(prev));
      else if (kind === "ledger") setLedger((prev) => merge(prev));
      else setImmutableAuditLogs((prev) => merge(prev));
    } catch {
      notifySaved("Network error while loading more records.");
    } finally {
      setLoadingMore(null);
    }
  }

  const salesQueryParams = useMemo(() => {
    const q = salesSearch.trim();
    let fromIso = "";
    let toIso = "";
    const now = new Date();
    if (salesDateRange === "TODAY") {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      fromIso = start.toISOString();
    } else if (salesDateRange === "7D") {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      fromIso = start.toISOString();
    } else if (salesDateRange === "30D") {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
      fromIso = start.toISOString();
    } else if (salesDateRange === "CUSTOM") {
      if (salesFromDate) {
        const d = new Date(`${salesFromDate}T00:00:00`);
        if (!Number.isNaN(d.getTime())) fromIso = d.toISOString();
      }
      if (salesToDate) {
        const d = new Date(`${salesToDate}T00:00:00`);
        if (!Number.isNaN(d.getTime())) {
          d.setDate(d.getDate() + 1);
          toIso = d.toISOString();
        }
      }
    }
    const isActive = Boolean(q || fromIso || toIso);
    return { q, fromIso, toIso, isActive };
  }, [salesSearch, salesDateRange, salesFromDate, salesToDate]);

  useEffect(() => {
    if (!currentUser || activeNav !== "sales") return;
    if (!salesQueryParams.isActive) {
      setSalesFilteredItems(null);
      setSalesFilteredCursor(null);
      setSalesFilterLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSalesFilterLoading(true);
      try {
        const params = new URLSearchParams({ limit: "50" });
        if (salesQueryParams.q) params.set("q", salesQueryParams.q);
        if (salesQueryParams.fromIso) params.set("from", salesQueryParams.fromIso);
        if (salesQueryParams.toIso) params.set("to", salesQueryParams.toIso);
        const res = await fetch(`/api/orders?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = await res.json();
        setSalesFilteredItems((data.items || []) as Order[]);
        setSalesFilteredCursor(data.nextCursor || null);
      } catch (err) {
        if ((err as { name?: string })?.name !== "AbortError") {
          notifySaved("Could not filter sales register.");
        }
      } finally {
        if (!controller.signal.aborted) setSalesFilterLoading(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeNav, currentUser, salesQueryParams]);

  async function loadMoreFilteredSales() {
    if (!salesFilteredCursor || loadingMore) return;
    setLoadingMore("orders");
    try {
      const params = new URLSearchParams({
        limit: "100",
        cursor: salesFilteredCursor,
      });
      if (salesQueryParams.q) params.set("q", salesQueryParams.q);
      if (salesQueryParams.fromIso) params.set("from", salesQueryParams.fromIso);
      if (salesQueryParams.toIso) params.set("to", salesQueryParams.toIso);
      const res = await fetch(`/api/orders?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        notifySaved(data.error || "Could not load more filtered orders.");
        return;
      }
      setSalesFilteredItems((prev) => {
        const base = prev || [];
        const seen = new Set(base.map((x) => x.id));
        return [...base, ...((data.items || []) as Order[]).filter((x) => !seen.has(x.id))];
      });
      setSalesFilteredCursor(data.nextCursor || null);
    } catch {
      notifySaved("Network error while loading more filtered orders.");
    } finally {
      setLoadingMore(null);
    }
  }

  const displayedSalesOrders = useMemo(() => {
    const source = salesQueryParams.isActive ? (salesFilteredItems ?? []) : orders;
    if (salesStatusFilter === "ALL") return source;
    if (salesStatusFilter === "CONFIRMED") return source.filter((o) => !o.isVoided);
    if (salesStatusFilter === "VOIDED") return source.filter((o) => Boolean(o.isVoided));
    return source.filter(
      (o) =>
        !o.isVoided &&
        (o.praSyncStatus === "PENDING_OFFLINE" || o.praSyncStatus === "FAILED")
    );
  }, [salesQueryParams.isActive, salesFilteredItems, orders, salesStatusFilter]);

  function renderLoadMore(kind: "orders" | "ledger" | "audit", loaded: number, total: number) {
    if (loaded >= total || loaded === 0) return null;
    return (
      <div className="flex items-center justify-between gap-3 p-4 border-t border-md-divider text-xs text-md-on-surface-variant">
        <span>
          Showing {loaded.toLocaleString()} of {total.toLocaleString()}
        </span>
        <Button
          variant="tonal"
          size="sm"
          disabled={loadingMore !== null}
          onClick={() => void loadMoreJournal(kind)}
        >
          {loadingMore === kind ? "Loading…" : "Load more"}
        </Button>
      </div>
    );
  }

  function exportPRACsv() {
    // Built on the server from every order, not just the rows loaded in this tab.
    const link = document.createElement("a");
    link.setAttribute("href", "/api/orders/export");
    link.setAttribute("download", "StackLyra_PRA_Sales_Tax_Register.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  // Browser tab shows the business, not the product tagline.
  const tabTitleName = tenant ? tenant.branding?.displayName || tenant.name : "";
  useEffect(() => {
    if (tabTitleName) document.title = `${tabTitleName} · StackLyra`;
  }, [tabTitleName]);

  if (authChecking) {
    return <WorkspaceSplash />;
  }

  if (!currentUser) {
    return (
      <AuthScreen
        users={users}
        activeSession={activeSession}
        onAuthSuccess={({
          user,
          tenant: authTenant,
          activeSession: ses,
          sessionAuditLogs: logs,
        }) => {
          setCurrentUser(user);
          if (authTenant) setTenant(authTenant);
          setActiveSession(ses);
          setSessionAuditLogs(logs);
          if (!hasGranularPermission(user.role, "settings:pra:manage")) {
            setSettingsSubTab("APPEARANCE");
          } else {
            setSettingsSubTab("SAAS_SUBSCRIPTION");
          }
          const tid = authTenant?.id || user.tenantId || "ten-stacklyra";
          void hydrateTenantLocalCrashStore(tid);
          void fetchScopedState();
        }}
      />
    );
  }

  const isSuperAdmin = currentUser.role === "ADMIN";
  const canManageInventory = hasGranularPermission(
    currentUser.role,
    "inventory:adjust"
  );
  const canArchiveInventory = hasGranularPermission(
    currentUser.role,
    "inventory:archive"
  );
  const canDeleteInvoices = hasGranularPermission(
    currentUser.role,
    "invoices:delete"
  );
  const canManagePurchasing = hasGranularPermission(
    currentUser.role,
    "purchasing:manage"
  );
  const canManageUsers = hasGranularPermission(
    currentUser.role,
    "users:manage"
  );
  /** The business's own name (owner-set), else the workspace name. */
  const businessDisplayName =
    tenant?.branding?.displayName || tenant?.name || ERP_BRAND_CONFIG.productName;
  const canManagePra = hasGranularPermission(
    currentUser.role,
    "settings:pra:manage"
  );

  // Permission-filtered navigation items (Section 3 requirement)
  const permittedNavItems = ERP_NAVIGATION_ITEMS.filter((item) =>
    hasGranularPermission(currentUser.role, item.permission)
  );
  const primaryNavItems = permittedNavItems.filter(
    (i) => i.section === "PRIMARY"
  );
  const systemNavItems = permittedNavItems.filter(
    (i) => i.section === "SYSTEM"
  );

  const renderNavIcon = (iconName: string) => {
    const props = { className: "w-5 h-5", strokeWidth: 1.8 };
    switch (iconName) {
      case "LayoutDashboard":
        return <LayoutDashboard {...props} />;
      case "Store":
        return <Store {...props} />;
      case "ShoppingBag":
        return <ShoppingBag {...props} />;
      case "Truck":
        return <Truck {...props} />;
      case "Package":
        return <Package {...props} />;
      case "FileText":
        return <FileText {...props} />;
      case "BookOpen":
        return <BookOpen {...props} />;
      case "Users":
        return <Users {...props} />;
      case "BarChart3":
        return <BarChart3 {...props} />;
      case "Info":
        return <Info {...props} />;
      default:
        return <Settings {...props} />;
    }
  };

  // Sidebar badges represent actionable items only (never lifetime historical row counts).
  const getNavBadgeCount = (key: ERPNavKey): number | undefined => {
    switch (key) {
      case "pos":
        return cart.length || undefined;
      case "sales": {
        if (resolveFiscalMode(praConfig) !== "CLOUD_API") return undefined;
        const pendingPra = orders.filter(
          (o) =>
            !o.isVoided &&
            (o.praSyncStatus === "PENDING_OFFLINE" || o.praSyncStatus === "FAILED")
        ).length;
        return pendingPra || undefined;
      }
      case "purchasing":
        return openPurchaseOrders || undefined;
      case "invoices": {
        const openInvoices = erpInvoices.filter(
          (inv) => inv.status !== "PAID" && inv.status !== "CANCELLED"
        ).length;
        return openInvoices || undefined;
      }
      default:
        return undefined;
    }
  };

  const renderFloorOpsSection = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-md-on-surface">
              Restaurant tables ({restaurantTables.length})
            </h3>
            <p className="text-xs text-md-on-surface-variant mt-0.5">
              Add or remove dining tables shown on the POS Terminal
            </p>
          </div>
          <StatusChip label="Dine-In" variant="primary" />
        </div>
        <form onSubmit={handleAddTable} className="flex gap-2">
          <CompactField
            value={newTableInput}
            onChange={setNewTableInput}
            placeholder="e.g. Table 1, Hall A-2, VIP-1"
            className="flex-1"
          />
          <Button type="submit" variant="filled" size="sm" icon={<Plus className="w-4 h-4" />}>
            Add table
          </Button>
        </form>
        {restaurantTables.length === 0 ? (
          <EmptyState
            title="No tables configured"
            subtitle="Add dining tables above to assign Dine-In orders in POS."
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            {restaurantTables.map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-md-surface-container-low border border-md-outline-variant text-sm text-md-on-surface"
              >
                <span>{t}</span>
                <button
                  type="button"
                  aria-label={`Remove table ${t}`}
                  onClick={() => void handleRemoveTable(t)}
                  className="text-md-error hover:opacity-75"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </Card>

      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-md-on-surface">
              Waiters &amp; servers ({servers.length})
            </h3>
            <p className="text-xs text-md-on-surface-variant mt-0.5">
              Add or remove floor servers assignable on POS orders
            </p>
          </div>
          <StatusChip label="Floor Team" variant="success" />
        </div>
        <form onSubmit={handleAddServer} className="flex gap-2">
          <CompactField
            value={newServerInput}
            onChange={setNewServerInput}
            placeholder="e.g. Ahmed Ali, Counter Self"
            className="flex-1"
          />
          <Button type="submit" variant="filled" size="sm" icon={<Plus className="w-4 h-4" />}>
            Add server
          </Button>
        </form>
        {servers.length === 0 ? (
          <EmptyState
            title="No servers configured"
            subtitle="Add servers above so cashiers can tag orders cleanly."
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            {servers.map((s) => (
              <span
                key={s}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-md-surface-container-low border border-md-outline-variant text-sm text-md-on-surface"
              >
                <span>{s}</span>
                <button
                  type="button"
                  aria-label={`Remove server ${s}`}
                  onClick={() => void handleRemoveServer(s)}
                  className="text-md-error hover:opacity-75"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </Card>
    </div>
  );

  const renderStaffProfilesSection = (showPasswordRotation: boolean) => (
    <div className="space-y-6">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-md-on-surface">
              Add staff
            </h2>
            <p className="text-xs text-md-on-surface-variant mt-0.5">
              Each person gets their own username and password and sees only what their role allows.
            </p>
          </div>
          <StatusChip label="Super Admin Control" variant="primary" />
        </div>

        <form onSubmit={handleCreateProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <OutlinedTextField
              label="Full name"
              required
              placeholder="e.g. Bilal Ahmed"
              value={newProfileName}
              onChange={setNewProfileName}
            />
            <OutlinedTextField
              label="Role"
              value={newProfileRole}
              onChange={(v) => setNewProfileRole(v as UserRole)}
              options={[
                { value: "CASHIER", label: "Cashier (POS only)" },
                { value: "MANAGER", label: "Manager (POS, menu, stock, purchasing)" },
                { value: "ADMIN", label: "Admin (full access, like the owner)" },
              ]}
            />
            <OutlinedTextField
              label="Username (for signing in)"
              mono
              required
              placeholder="e.g. bilal"
              value={newProfileUsername}
              onChange={(v) => setNewProfileUsername(v.toLowerCase().replace(/[^a-z0-9._-]/g, ""))}
            />
            <OutlinedTextField
              label="Password (min 8)"
              type="password"
              required
              placeholder="Give this to them privately"
              value={newProfilePassword}
              onChange={setNewProfilePassword}
            />
            <OutlinedTextField
              label="Job title (optional)"
              placeholder="e.g. Evening Cashier"
              value={newProfileTitle}
              onChange={setNewProfileTitle}
            />
            <OutlinedTextField
              label="Email (optional)"
              type="email"
              placeholder="name@business.com"
              value={newProfileEmail}
              onChange={setNewProfileEmail}
            />
          </div>
          <Button
            type="submit"
            variant="filled"
            disabled={savingProfile}
            icon={<Plus className="w-4 h-4" strokeWidth={1.8} />}
          >
            {savingProfile ? "Saving…" : `Add ${newProfileRole === "ADMIN" ? "admin" : newProfileRole.toLowerCase()}`}
          </Button>
        </form>
      </Card>

      {showPasswordRotation && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-md-on-surface">
                Rotate Super Admin password
              </h2>
              <p className="text-xs text-md-on-surface-variant mt-0.5">
                Updates your salted scrypt password hash in MongoDB Atlas immediately.
              </p>
            </div>
            <StatusChip label="scrypt KDF" variant="success" />
          </div>
          <form onSubmit={handleChangeAdminPassword} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <OutlinedTextField
                label="Current password"
                type="password"
                required
                value={currentAdminPassword}
                onChange={setCurrentAdminPassword}
              />
              <OutlinedTextField
                label="New password (min 8)"
                type="password"
                required
                value={nextAdminPassword}
                onChange={setNextAdminPassword}
              />
              <OutlinedTextField
                label="Confirm new password"
                type="password"
                required
                value={confirmAdminPassword}
                onChange={setConfirmAdminPassword}
              />
            </div>
            <Button
              type="submit"
              variant="tonal"
              disabled={savingAdminPassword}
              icon={<KeyRound className="w-4 h-4" strokeWidth={1.8} />}
            >
              {savingAdminPassword ? "Updating…" : "Update Super Admin password"}
            </Button>
          </form>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {users.map((u) => {
          const isSelf = u.id === currentUser.id;
          const adminCount = users.filter((x) => x.role === "ADMIN").length;
          const cannotRemove = isSelf || (u.role === "ADMIN" && adminCount <= 1);
          const isPasswordProfile = u.role === "ADMIN" || u.authType === "PASSWORD";
          return (
            <Card key={u.id} className="space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <StatusChip
                    label={u.role === "ADMIN" ? "OWNER / SUPER ADMIN" : u.role}
                    variant={
                      u.role === "ADMIN"
                        ? "primary"
                        : u.role === "MANAGER"
                        ? "success"
                        : "neutral"
                    }
                  />
                  <span className="font-mono text-xs text-md-on-surface-variant">
                    {isPasswordProfile ? "Password set" : "PIN only: set a password"}
                  </span>
                </div>
                <div>
                  <div className="font-medium text-base text-md-on-surface">
                    {u.name}
                  </div>
                  <div className="text-xs text-md-on-surface-variant">
                    @{u.username || u.email.split("@")[0]} · {u.title} · {u.email}
                  </div>
                </div>
                <div className="text-[11px] text-md-on-surface-variant pt-1">
                  {u.role === "ADMIN"
                    ? "Full access: Ledger, Deletes/Voids, MongoDB, PRA & Profiles"
                    : u.role === "MANAGER"
                    ? "POS, Discounts & Menu/Stock edits (No Ledger or Deletes)"
                    : "POS Terminal & Read-only Catalog (No Ledger or Deletes)"}
                </div>
              </div>

              <div className="pt-2 border-t border-md-divider flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-md-on-surface-variant">
                  {isSelf
                    ? "You"
                    : staffSessionCounts[u.id]
                    ? `Signed in on ${staffSessionCounts[u.id]} device${staffSessionCounts[u.id] === 1 ? "" : "s"}`
                    : "Not signed in"}
                </span>
                <div className="inline-flex items-center gap-1 flex-wrap justify-end">
                  {!isSelf && (
                    <Button
                      variant="text"
                      size="sm"
                      icon={<KeyRound className="w-3.5 h-3.5" strokeWidth={1.8} />}
                      onClick={() => {
                        setPasswordResetValue("");
                        setPasswordResetFor({ id: u.id, name: u.name });
                      }}
                    >
                      Reset password
                    </Button>
                  )}
                  {!isSelf && Boolean(staffSessionCounts[u.id]) && (
                    <Button
                      variant="text"
                      size="sm"
                      icon={<LogOut className="w-3.5 h-3.5" strokeWidth={1.8} />}
                      onClick={() =>
                        setPendingConfirm({
                          title: `Sign ${u.name} out?`,
                          message:
                            "They'll be signed out on every device within a few seconds and must sign in again with their PIN or password.",
                          confirmLabel: "Sign out",
                          onConfirm: () => void handleSignOutUser(u.id, u.name),
                        })
                      }
                    >
                      Sign out
                    </Button>
                  )}
                  {!cannotRemove && (
                    <Button
                      variant="text"
                      size="sm"
                      icon={<Trash2 className="w-3.5 h-3.5 text-md-error" strokeWidth={1.8} />}
                      onClick={() =>
                        setPendingConfirm({
                          title: `Remove ${u.name}?`,
                          message:
                            "Their profile is deleted and they're signed out everywhere. Their past sales and audit history are kept.",
                          confirmLabel: "Remove profile",
                          onConfirm: () => void handleDeleteProfile(u.id, u.name),
                        })
                      }
                      className="text-md-error!"
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-md-surface text-md-on-surface">
      {/* =================================================================== */}
      {/* 1. MATERIAL 3 NAVIGATION DRAWER (≥1024px: 264px, 600-1023px: 80px)  */}
      {/* =================================================================== */}
      <aside className="hidden sm:flex flex-col justify-between shrink-0 sticky top-0 h-screen z-30 bg-md-surface-container-low border-r border-md-divider w-20 lg:w-[264px] p-3">
        <div className="space-y-4 overflow-y-auto -mx-1.5 px-1.5 pb-2">
          {/* Brand Row */}
          <div className="flex items-center gap-3 px-2 py-2">
            <BrandMark logoUrl={tenant?.branding?.logoDataUrl} name={businessDisplayName} size={40} className="shrink-0" />
            <div className="hidden lg:block min-w-0">
              <div className="font-medium text-base text-md-on-surface truncate leading-tight" title={businessDisplayName}>
                {businessDisplayName}
              </div>
              <div className="text-xs text-md-on-surface-variant truncate">
                {tenant?.branding?.logoDataUrl || tenant?.branding?.displayName
                  ? `Powered by ${ERP_BRAND_CONFIG.productName}`
                  : `${ERP_BRAND_CONFIG.productName} · ${ERP_VERSION_TAG}`}
              </div>
            </div>
          </div>

          {/* Extended FAB (+ Create Menu) */}
          <div className="relative">
            <div className="hidden lg:block">
              <ExtendedFab
                icon={<Plus className="w-5 h-5" strokeWidth={2} />}
                label="Create"
                onClick={() => setCreateMenuOpen((prev) => !prev)}
              />
            </div>
            <div className="lg:hidden flex justify-center">
              <ExtendedFab
                collapsed
                icon={<Plus className="w-5 h-5" strokeWidth={2} />}
                label="Create"
                onClick={() => setCreateMenuOpen((prev) => !prev)}
              />
            </div>

            {createMenuOpen && (
              <div className="absolute left-0 top-16 z-40 w-56 rounded-2xl bg-md-surface-container-lowest border border-md-outline-variant shadow-lg py-2 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    setActiveNav("invoices");
                    setInvoiceViewKey("NEW");
                    setCreateMenuOpen(false);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-md-surface-container-low text-md-on-surface font-medium"
                >
                  New invoice
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveNav("pos");
                    setCreateMenuOpen(false);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-md-surface-container-low text-md-on-surface"
                >
                  New sales order (POS)
                </button>
                {canManagePurchasing && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav("purchasing");
                      setNewPurchaseOrderSignal((n) => n + 1);
                      setCreateMenuOpen(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-md-surface-container-low text-md-on-surface"
                  >
                    New purchase order
                  </button>
                )}
                {canManageInventory && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav("inventory");
                      setCreateMenuOpen(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-md-surface-container-low text-md-on-surface"
                  >
                    New product
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Primary Navigation Items */}
          <nav aria-label="Main navigation" className="space-y-1">
            {primaryNavItems.map((item) => (
              <div key={item.key}>
                <div className="hidden lg:block">
                  <NavItem
                    icon={renderNavIcon(item.iconName)}
                    label={item.label}
                    active={activeNav === item.key}
                    badgeCount={getNavBadgeCount(item.key)}
                    onClick={() => {
                      setActiveNav(item.key);
                      if (item.key === "invoices") setInvoiceViewKey("LIST");
                    }}
                  />
                </div>
                <div className="lg:hidden">
                  <NavItem
                    collapsed
                    icon={renderNavIcon(item.iconName)}
                    label={item.label}
                    active={activeNav === item.key}
                    onClick={() => {
                      setActiveNav(item.key);
                      if (item.key === "invoices") setInvoiceViewKey("LIST");
                    }}
                  />
                </div>
              </div>
            ))}

            <div className="my-2 border-t border-md-divider" />

            {systemNavItems.map((item) => (
              <div key={item.key}>
                <div className="hidden lg:block">
                  <NavItem
                    icon={renderNavIcon(item.iconName)}
                    label={item.label}
                    active={activeNav === item.key}
                    onClick={() => setActiveNav(item.key)}
                  />
                </div>
                <div className="lg:hidden">
                  <NavItem
                    collapsed
                    icon={renderNavIcon(item.iconName)}
                    label={item.label}
                    active={activeNav === item.key}
                    onClick={() => setActiveNav(item.key)}
                  />
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Bottom Active User Chip */}
        <div className="hidden lg:flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-md-surface-container-lowest border border-md-outline-variant">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <Avatar initials={currentUser.avatarInitials} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-md-on-surface truncate">
                {currentUser.name}
              </div>
              <button
                type="button"
                onClick={() => setShowSessionId((prev) => !prev)}
                title={showSessionId ? "Hide session ID" : "Click to reveal full session ID"}
                className="block max-w-full text-left text-[11px] text-md-on-surface-variant hover:text-md-on-surface font-mono transition-colors"
              >
                {showSessionId ? (
                  <span className="break-all">
                    {currentUser.role} · {activeSession?.sessionId || "JWT"}
                  </span>
                ) : (
                  <span className="block truncate">
                    {currentUser.role} ·{" "}
                    {activeSession?.sessionId
                      ? `•••${activeSession.sessionId.slice(-4)}`
                      : "Active"}
                  </span>
                )}
              </button>
            </div>
          </div>
          <Button
            variant="icon"
            aria-label="Sign out"
            onClick={handleLogoutSession}
            className="w-9! h-9! shrink-0"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.8} />
          </Button>
        </div>
      </aside>

      {/* Mobile Modal Drawer (<600px) */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-md-on-surface/40 sm:hidden"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-[272px] max-w-[85vw] h-full bg-md-surface-container-low p-4 flex flex-col justify-between"
          >
            <div className="space-y-4 overflow-y-auto -mx-1.5 px-1.5 pb-2">
              <div className="flex items-center justify-between px-2">
                <div className="flex items-center gap-3">
                  <BrandMark logoUrl={tenant?.branding?.logoDataUrl} name={businessDisplayName} size={40} className="shrink-0" />
                  <span className="font-medium text-base truncate">
                    {businessDisplayName}
                  </span>
                </div>
                <Button
                  variant="icon"
                  aria-label="Close drawer"
                  onClick={() => setMobileDrawerOpen(false)}
                >
                  <X className="w-5 h-5" />
                </Button>
              </div>

              <nav className="space-y-1">
                {permittedNavItems.map((item) => (
                  <NavItem
                    key={item.key}
                    icon={renderNavIcon(item.iconName)}
                    label={item.label}
                    active={activeNav === item.key}
                    badgeCount={getNavBadgeCount(item.key)}
                    onClick={() => {
                      setActiveNav(item.key);
                      setMobileDrawerOpen(false);
                    }}
                  />
                ))}
              </nav>
            </div>
          </aside>
        </div>
      )}

      {/* =================================================================== */}
      {/* 2. MAIN CONTENT AREA + MATERIAL 3 TOP BAR                           */}
      {/* =================================================================== */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar — shares exact max-w-[1600px] + px-3 sm:px-5 container as <main> for vertical alignment */}
        <header className="sticky top-0 z-20 bg-md-surface/85 backdrop-blur-md supports-[backdrop-filter]:bg-md-surface/75 border-b border-md-divider">
          <div className="max-w-[1600px] w-full mx-auto px-3 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-2xl">
            <Button
              variant="icon"
              aria-label="Open navigation menu"
              onClick={() => setMobileDrawerOpen(true)}
              className="sm:hidden"
            >
              <Menu className="w-5 h-5" strokeWidth={1.8} />
            </Button>

            {/* 56px Tall Pill Search Field (Opens Command Palette on Click / Ctrl K) */}
            <SearchBar
              onOpenPalette={() => setCommandPaletteOpen(true)}
              placeholder="Search orders, customers, products…"
            />
          </div>

          {/* Right Side Touch-Target Action Icons & User Menu (shrink-0 prevents squishing on phones) */}
          <div className="flex items-center gap-1 sm:gap-2 relative shrink-0">
            {(!isOnline || syncQueue.length > 0) && (
              <button
                type="button"
                onClick={() => void flushSyncQueue()}
                title="Click to sync pending offline changes"
                className={`px-2.5 py-1 rounded-full text-xs font-semibold border flex items-center shrink-0 whitespace-nowrap gap-1.5 transition ${
                  !isOnline
                    ? "bg-md-error-container text-md-on-error-container border-md-error/30"
                    : "bg-md-warning-container text-md-on-warning-container border-md-outline-variant"
                }`}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${syncingQueue ? "animate-spin" : ""}`}
                />
                <span>
                  {!isOnline
                    ? `Offline${syncQueue.length > 0 ? ` (${syncQueue.length})` : ""}`
                    : syncingQueue
                    ? "Syncing…"
                    : `Sync ${syncQueue.length}`}
                </span>
              </button>
            )}
            <ThemeToggle />

            <Button
              variant="icon"
              aria-label="About StackLyra ERP and shortcuts"
              onClick={() => setActiveNav("about")}
              className="max-sm:hidden!"
            >
              <HelpCircle className="w-5 h-5" strokeWidth={1.8} />
            </Button>

            <div className="relative hidden sm:block shrink-0">
              <Button
                variant="icon"
                aria-label="Notifications"
                onClick={() => setActiveNav("dashboard")}
              >
                <Bell className="w-5 h-5" strokeWidth={1.8} />
              </Button>
              {pendingTasksCount > 0 && (
                <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-md-error text-md-on-primary text-[10px] font-medium flex items-center justify-center pointer-events-none">
                  {pendingTasksCount}
                </span>
              )}
            </div>

            <button
              type="button"
              aria-label="User profile and workspace menu"
              onClick={() => setAvatarMenuOpen((prev) => !prev)}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center shrink-0 hover:bg-md-surface-container-high transition"
            >
              <Avatar initials={currentUser.avatarInitials} variant="tertiary" />
            </button>

            {avatarMenuOpen && (
              <div className="absolute right-0 top-14 z-40 w-64 rounded-2xl bg-md-surface-container-lowest shadow-(--md-elevation-3) py-2 text-sm md-anim-dialog origin-top-right">
                <div className="px-4 py-2.5 border-b border-md-divider">
                  <div className="font-medium text-md-on-surface">
                    {currentUser.name}
                  </div>
                  <div className="text-xs text-md-on-surface-variant">
                    {currentUser.email} · {currentUser.role}
                  </div>
                </div>
                {canManageUsers && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav("settings");
                      setSettingsSubTab("RESTAURANT_PROFILES");
                      setAvatarMenuOpen(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-md-surface-container-low text-md-on-surface"
                  >
                    Profile &amp; role permissions
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveNav("settings");
                    setSettingsSubTab("SESSION_JWT_MANAGER");
                    setAvatarMenuOpen(false);
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-md-surface-container-low text-md-on-surface"
                >
                  {isSuperAdmin ? "Switch company / JWT session" : "Active JWT session"}
                </button>
                <div className="my-1 border-t border-md-divider" />
                <button
                  type="button"
                  onClick={() => {
                    setAvatarMenuOpen(false);
                    handleLogoutSession();
                  }}
                  className="w-full px-4 py-2.5 text-left hover:bg-md-error-container text-md-error font-medium"
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
          </div>
        </header>

        {/* Page Container (matches <header> px-3 sm:px-5 & max-w-[1600px] exactly) */}
        <main className="px-3 sm:px-5 py-4 sm:py-5 flex-1 max-w-[1600px] w-full mx-auto">
          {failedSyncQueue.length > 0 && (
            <div className="mb-5 rounded-2xl border border-md-error/40 bg-md-error-container/70 text-md-on-error-container p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-sm font-semibold">
                  {failedSyncQueue.length} offline transaction(s) were rejected by the server and preserved for review
                </div>
                <span className="text-xs opacity-80">
                  Nothing was deleted — retry after resolving the issue or dismiss once manually reconciled.
                </span>
              </div>
              <div className="space-y-2">
                {failedSyncQueue.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 flex-wrap rounded-xl bg-md-surface-container-lowest/90 text-md-on-surface px-3 py-2 text-xs border border-md-outline-variant"
                  >
                    <div className="space-y-0.5">
                      <div className="font-semibold">
                        {item.label || `${item.method} ${item.url}`}{" "}
                        <span className="font-mono text-[11px] text-md-on-surface-variant">
                          ({new Date(item.createdAt).toLocaleTimeString()})
                        </span>
                      </div>
                      <div className="text-md-error">{item.error}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {isAllowedOutboxEntry(item) && (
                        <Button
                          variant="tonal"
                          size="sm"
                          onClick={() => handleRetryFailedSync(item)}
                        >
                          Retry
                        </Button>
                      )}
                      <Button
                        variant="outlined"
                        size="sm"
                        onClick={() => handleDismissFailedSync(item.id)}
                      >
                        Dismiss
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div key={activeNav} className="md-anim-rise">
          {/* =============================================================== */}
          {/* PAGE 5.1: DASHBOARD                                             */}
          {/* =============================================================== */}
          {activeNav === "dashboard" && (
            <DashboardView
              orders={orders}
              ordersSummary={summary?.orders}
              erpInvoices={erpInvoices}
              parties={parties}
              tasks={waitingTasks}
              stockItems={stockMonitor}
              canViewLedger={canViewLedger}
              canAdjustStock={canManageInventory}
              onApproveTask={handleApproveTask}
              onReorderStock={handleReorderStock}
              onNavigate={(target) => setActiveNav(target as ERPNavKey)}
              onSelectOrderReceipt={(ord) => setActiveReceiptOrder(ord)}
              banner={
                canManageInventory || canManageUsers ? (
                  <GettingStarted
                    workspaceId={activeTenantId || "default"}
                    steps={[
                      {
                        id: "catalog",
                        title: tenant?.segment === "RETAIL" ? "Add your products" : "Add your menu",
                        description:
                          "Type items in one by one, or import a whole price list from Excel in a minute.",
                        done: products.length > 0,
                        actionLabel: "Import from spreadsheet",
                        onAction: () => {
                          setInventoryTab("MENU");
                          setActiveNav("inventory");
                          setImportKind("products");
                        },
                      },
                      ...(canManagePra
                        ? [
                            {
                              id: "branding",
                              title: "Add your logo",
                              description: "Your logo and business name appear at the top of the app and on receipts.",
                              done: Boolean(tenant?.branding?.logoDataUrl),
                              actionLabel: "Add logo",
                              onAction: () => {
                                setActiveNav("settings");
                                setSettingsSubTab("BUSINESS_PROFILE");
                              },
                            },
                          ]
                        : []),
                      {
                        id: "tax",
                        title: "Check your tax rates",
                        description: `Cash ${praConfig.cashTaxRate}% · Card ${praConfig.cardTaxRate}%. Make sure these match your registration.`,
                        done: Boolean(praConfig.ntn),
                        actionLabel: "Open tax settings",
                        onAction: () => {
                          setActiveNav("settings");
                          setSettingsSubTab("TAX_RULES");
                        },
                      },
                      ...(tenant?.segment === "RETAIL"
                        ? []
                        : [
                            {
                              id: "tables",
                              title: "Add tables and waiters",
                              description: "So dine-in orders can be assigned to a table and server.",
                              done: restaurantTables.length > 0,
                              actionLabel: "Set up floor",
                              onAction: () => {
                                setActiveNav("settings");
                                setSettingsSubTab("RESTAURANT_PROFILES");
                              },
                            },
                          ]),
                      {
                        id: "staff",
                        title: "Invite your staff",
                        description: "Give each person their own username and password so every sale is tracked to them.",
                        done: users.length > 1,
                        actionLabel: "Add staff",
                        onAction: () => setActiveNav("hr"),
                      },
                      {
                        id: "sale",
                        title: "Make your first sale",
                        description: "Ring up a test order on the POS screen and print the receipt.",
                        done: (summary?.orders.count ?? orders.length) > 0,
                        actionLabel: "Open POS",
                        onAction: () => setActiveNav("pos"),
                      },
                    ]}
                  />
                ) : undefined
              }
            />
          )}

          {/* =============================================================== */}
          {/* PAGE 5.2 & 5.3: INVOICES LIST & NEW INVOICE                     */}
          {/* =============================================================== */}
          {activeNav === "invoices" && (
            <InvoicesView
              key={invoiceViewKey}
              initialMode={invoiceViewKey}
              tenantId={activeTenantId}
              currentUserId={currentUser?.id}
              currentUserName={currentUser?.name}
              parties={parties}
              products={products}
              invoices={erpInvoices}
              onInvoicesChange={setErpInvoices}
              canDeleteInvoices={canDeleteInvoices}
              onShowSnackbar={notifySaved}
            />
          )}

          {/* =============================================================== */}
          {/* POS TERMINAL (HYBRID RESTAURANT + RETAIL COUNTER)               */}
          {/* =============================================================== */}
          {activeNav === "pos" && (
            <div className="space-y-4">
              <PageHeader
                title="POS Terminal"
                subtitle="Fast 4-column counter menu with instant upfront checkout & live PRA e-IMS"
                actions={
                  <SegmentedButton
                    value={segmentFilter}
                    onChange={setSegmentFilter}
                    options={[
                      { value: "ALL", label: `All (${products.length})` },
                      { value: "RESTAURANT", label: "Restaurant" },
                      { value: "RETAIL", label: "Retail" },
                    ]}
                  />
                }
              />

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                {/* LEFT 8 COLS: COMPACT 4-COLUMN MENU CARDS */}
                <div className="xl:col-span-8 space-y-3">
                  <Card className="p-3! space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <form
                        onSubmit={handleBarcodeScan}
                        className="flex items-center gap-1.5 flex-1 min-w-0 w-full sm:w-auto sm:max-w-xs"
                      >
                        <CompactField
                          value={barcodeInput}
                          onChange={setBarcodeInput}
                          placeholder="Scan barcode or SKU…"
                          className="flex-1 min-w-0"
                        />
                        <Button type="submit" variant="tonal" size="sm">
                          Add
                        </Button>
                      </form>

                      <CompactField
                        value={searchQuery}
                        onChange={setSearchQuery}
                        placeholder="Search menu items…"
                        className="w-full sm:w-60 min-w-0"
                      />
                    </div>

                    <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      {categories.map((cat) => (
                        <FilterChip
                          key={cat}
                          label={cat}
                          selected={categoryFilter === cat}
                          onClick={() => setCategoryFilter(cat)}
                        />
                      ))}
                    </div>
                  </Card>

                  {/* 4-Column Space-Efficient Product Grid */}
                  {filteredProducts.length === 0 ? (
                    <Card className="flex flex-col items-center justify-center py-6 gap-3">
                      <EmptyState
                        title="No menu items available"
                        subtitle={
                          products.length === 0
                            ? "Add restaurant dishes in Menu & Material Stock to start billing."
                            : "No dishes match your active search or category filter."
                        }
                      />
                      {products.length === 0 && canManageInventory && (
                        <div className="flex flex-wrap justify-center gap-2">
                          <Button
                            variant="filled"
                            onClick={() => {
                              setInventoryTab("MENU");
                              setActiveNav("inventory");
                            }}
                          >
                            Add menu dishes
                          </Button>
                          <Button
                            variant="tonal"
                            icon={<Upload className="w-4 h-4" />}
                            onClick={() => {
                              setInventoryTab("MENU");
                              setActiveNav("inventory");
                              setImportKind("products");
                            }}
                          >
                            Import from spreadsheet
                          </Button>
                        </div>
                      )}
                    </Card>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                      {filteredProducts.map((product) => (
                        <Card
                          key={product.id}
                          interactive
                          className="p-2.5! rounded-2xl! flex flex-col justify-between group cursor-pointer"
                        >
                          <div
                            onClick={() => {
                              if (product.variants.length === 1) {
                                addToCart(product, product.variants[0]);
                              }
                            }}
                          >
                            <DishVisual
                              product={product}
                              canEditImage={canManageInventory}
                              onImageUpload={handleUpdateProductImage}
                            />
                            <div className="mt-2 px-0.5">
                              <div className="text-[10px] font-medium uppercase tracking-wide text-md-on-surface-variant truncate">
                                {product.category}
                              </div>
                              <h3
                                title={product.name}
                                className="text-[13px] font-semibold text-md-on-surface leading-tight line-clamp-1 mt-0.5"
                              >
                                {product.name}
                              </h3>
                            </div>
                          </div>

                          <div className="mt-2 pt-2 border-t border-md-divider grid grid-cols-1 gap-1">
                            {product.variants.map((variant) => (
                              <button
                                key={variant.id}
                                type="button"
                                onClick={() => addToCart(product, variant)}
                                className="w-full h-7 px-2.5 rounded-lg border-0 bg-md-surface-container-low hover:bg-md-primary text-md-on-surface hover:text-md-on-primary text-[11px] font-medium flex items-center justify-between gap-1 transition-all duration-150 active:scale-[0.98]"
                              >
                                <span className="truncate">{variant.name}</span>
                                <span className="font-mono tabular-nums font-semibold shrink-0">
                                  {variant.price.toLocaleString()} +
                                </span>
                              </button>
                            ))}
                          </div>
                        </Card>
                      ))}
                    </div>
                  )}
                </div>

                {/* RIGHT 4 COLS: STREAMLINED UPFRONT CHECKOUT PANEL */}
                <Card className="xl:col-span-4 p-4! space-y-3 xl:sticky xl:top-20">
                  {/* 1. Upfront Total + Primary Checkout CTA */}
                  <div className="space-y-2.5">
                    <div className="flex items-end justify-between gap-2 tabular-nums">
                      <div>
                        <div className="text-xs font-semibold text-md-on-surface flex items-center gap-1.5">
                          <span>Current Bill</span>
                          <span className="px-1.5 py-0.5 rounded-md bg-md-surface-container-low text-[10px] font-mono text-md-on-surface-variant">
                            {cart.reduce((sum, i) => sum + i.quantity, 0)} items
                          </span>
                        </div>
                        <div className="text-[11px] text-md-on-surface-variant mt-0.5">
                          Sub {liveTaxBreakdown.grossSubtotal.toLocaleString()} · GST{" "}
                          {liveTaxBreakdown.totalSalesTax.toLocaleString()}
                          {liveTaxBreakdown.discountAmount > 0
                            ? ` · Disc -${liveTaxBreakdown.discountAmount.toLocaleString()}`
                            : ""}
                          {(liveTaxBreakdown.posServiceFee ?? 0) > 0
                            ? ` · Fee ${liveTaxBreakdown.posServiceFee}`
                            : ""}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-2xl font-mono font-bold text-md-primary-strong leading-none">
                          PKR {liveTaxBreakdown.grandTotal.toLocaleString()}
                        </div>
                      </div>
                    </div>

                    <Button
                      variant="filled"
                      size="lg"
                      className="w-full"
                      disabled={cart.length === 0 || submittingOrder}
                      icon={<Printer className="w-4 h-4" strokeWidth={1.8} />}
                      onClick={handleCheckout}
                    >
                      {submittingOrder
                        ? "Fiscalizing…"
                        : cart.length === 0
                        ? "Add items to checkout"
                        : `Checkout & Print · PKR ${liveTaxBreakdown.grandTotal.toLocaleString()}`}
                    </Button>
                  </div>

                  {/* 2. Compact Order Type Bar + Payment Method Strip */}
                  <div className="space-y-2 pt-1 border-t border-md-divider">
                    <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-md-surface-container-low">
                      {(
                        [
                          { id: "DINE_IN", label: "Dine-in" },
                          { id: "TAKEAWAY", label: "Takeaway" },
                          { id: "DELIVERY", label: "Delivery" },
                          { id: "RETAIL_COUNTER", label: "Retail" },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setOrderType(m.id)}
                          className={`h-7 rounded-lg text-[11px] font-medium transition-all ${
                            orderType === m.id
                              ? "bg-md-secondary text-md-on-secondary shadow-2xs"
                              : "text-md-on-surface-variant hover:text-md-on-surface"
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-5 gap-1">
                      {(
                        [
                          { id: "CASH", label: `Cash`, sub: `${praConfig.cashTaxRate}%` },
                          { id: "CARD", label: `Card`, sub: `${praConfig.cardTaxRate}%` },
                          { id: "JAZZCASH_EASYPAISA", label: `QR`, sub: `${praConfig.cardTaxRate}%` },
                          { id: "SPLIT", label: "Split", sub: "Mix" },
                          { id: "KHATA_CREDIT", label: "Khata", sub: "Cr" },
                        ] as const
                      ).map((pm) => (
                        <button
                          key={pm.id}
                          type="button"
                          onClick={() => setPaymentMethod(pm.id)}
                          className={`py-1.5 px-1 rounded-xl border text-center transition-all leading-tight ${
                            paymentMethod === pm.id
                              ? "bg-md-primary text-md-on-primary border-md-primary shadow-2xs"
                              : "bg-md-surface-container-low text-md-on-surface border-md-outline-variant/60 hover:bg-md-surface-container-high"
                          }`}
                        >
                          <div className="text-[11px] font-semibold">{pm.label}</div>
                          <div
                            className={`text-[9px] font-mono ${
                              paymentMethod === pm.id ? "opacity-90" : "text-md-on-surface-variant"
                            }`}
                          >
                            {pm.sub}
                          </div>
                        </button>
                      ))}
                    </div>

                    {paymentMethod === "CASH" && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <CompactField
                          value={cashTendered}
                          onChange={setCashTendered}
                          placeholder={`Cash received (PKR ${liveTaxBreakdown.grandTotal.toLocaleString()})`}
                          className="flex-1 font-mono"
                        />
                        {Number(cashTendered) > liveTaxBreakdown.grandTotal && (
                          <div className="shrink-0 px-2.5 py-1.5 rounded-xl bg-md-success-container text-md-on-success-container text-xs font-mono font-semibold tabular-nums">
                            Chg {(Number(cashTendered) - liveTaxBreakdown.grandTotal).toLocaleString()}
                          </div>
                        )}
                      </div>
                    )}

                    {paymentMethod === "SPLIT" && (
                      <div className="p-2.5 rounded-xl bg-md-surface-container-low space-y-1.5 text-xs border border-md-outline-variant/50">
                        <div className="flex justify-between font-medium text-md-on-surface">
                          <span>Cash {Math.round(splitCashRatio * 100)}% (PKR {Math.round(liveTaxBreakdown.grandTotal * splitCashRatio).toLocaleString()})</span>
                          <span>Card {Math.round((1 - splitCashRatio) * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          aria-label="Split cash percentage"
                          value={Math.round(splitCashRatio * 100)}
                          onChange={(e) => setSplitCashRatio(Number(e.target.value) / 100)}
                          className="w-full accent-(--md-primary)"
                        />
                      </div>
                    )}

                    {paymentMethod === "KHATA_CREDIT" && (
                      <div>
                        {parties.filter((p) => p.type === "CUSTOMER").length > 0 ? (
                          <OutlinedTextField
                            label="Customer Khata account"
                            value={selectedKhataId}
                            onChange={setSelectedKhataId}
                            options={parties
                              .filter((p) => p.type === "CUSTOMER")
                              .map((p) => ({
                                value: p.id,
                                label: `${p.name} (Bal: PKR ${p.currentBalance.toLocaleString()})`,
                              }))}
                          />
                        ) : (
                          <div className="text-xs text-md-error bg-md-error-container/60 rounded-xl px-3 py-2">
                            Add a Customer party in Ledger before billing on credit.
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 3. Clean Scrollable Cart List */}
                  <div className="border-t border-b border-md-divider py-2 space-y-1.5">
                    {cart.length > 0 && (
                      <div className="flex items-center justify-between text-[11px] text-md-on-surface-variant px-0.5 pb-0.5">
                        <span>Order items</span>
                        <button
                          type="button"
                          onClick={() => {
                            setCart([]);
                            setDiscountAmount(0);
                            setCashTendered("");
                          }}
                          className="text-md-error hover:underline font-medium"
                        >
                          Clear
                        </button>
                      </div>
                    )}
                    <div className="max-h-60 overflow-y-auto [scrollbar-gutter:stable] [scrollbar-width:thin] space-y-1.5 pr-0.5">
                      {cart.length === 0 ? (
                        <div className="text-center py-5 text-xs text-md-on-surface-variant">
                          Tap any item card or scan a SKU to build an order.
                        </div>
                      ) : (
                        cart.map((item) => (
                          <div
                            key={item.cartItemId}
                            className="p-2 rounded-xl bg-md-surface-container-low border border-md-outline-variant/40 space-y-1.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-md-on-surface truncate">
                                  {item.name}{" "}
                                  <span className="text-[11px] text-md-primary font-normal">
                                    · {item.variantName}
                                  </span>
                                </div>
                              </div>
                              <div className="font-mono font-semibold tabular-nums text-md-on-surface shrink-0">
                                {(item.unitPrice * item.quantity).toLocaleString()}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(item.cartItemId, -1)}
                                  className="w-6 h-6 rounded-full border border-md-outline-variant/60 bg-md-surface-container-lowest hover:bg-md-secondary-container text-xs font-bold transition-all active:scale-95"
                                >
                                  -
                                </button>
                                <span className="w-5 text-center font-mono text-xs font-medium tabular-nums">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(item.cartItemId, 1)}
                                  className="w-6 h-6 rounded-full border border-md-outline-variant/60 bg-md-surface-container-lowest hover:bg-md-secondary-container text-xs font-bold transition-all active:scale-95"
                                >
                                  +
                                </button>
                                <span className="text-[10px] font-mono text-md-on-surface-variant ml-1">
                                  @{item.unitPrice.toLocaleString()}
                                </span>
                              </div>

                              <div className="flex items-center gap-1">
                                {item.segment === "RESTAURANT" && (
                                  <CompactSelect
                                    variant="subtle"
                                    minMenuWidth={155}
                                    value={item.notes || ""}
                                    placeholder="Note…"
                                    ariaLabel="Chef note"
                                    onChange={(val) => updateItemNote(item.cartItemId, val)}
                                    options={[
                                      { value: "", label: "Note…" },
                                      ...QUICK_CHEF_NOTES.map((n) => ({
                                        value: n,
                                        label: n,
                                      })),
                                    ]}
                                  />
                                )}
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(item.cartItemId, -item.quantity)}
                                  aria-label="Remove item"
                                  className="text-md-on-surface-variant hover:text-md-error p-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.8} />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* 4. Collapsible Order Details & Options (Table/Customer, Discount, NTN, Service Charge) */}
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setCheckoutOptionsOpen((prev) => !prev)}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-md-surface-container-low hover:bg-md-surface-container-high border border-md-outline-variant/50 text-xs transition-colors"
                    >
                      <span className="font-medium text-md-on-surface truncate">
                        {orderType === "DINE_IN"
                          ? `${tableNumber || "No table"} · ${waiterName || "No server"}`
                          : customerName || "Walk-in customer"}
                        {discountAmount > 0 ? ` · Disc ${discountAmount}` : ""}
                      </span>
                      <span className="text-[11px] font-medium text-md-primary shrink-0 ml-2">
                        {checkoutOptionsOpen ? "Hide options ▴" : "Options ▾"}
                      </span>
                    </button>

                    {checkoutOptionsOpen && (
                      <div className="space-y-2.5 pt-1">
                        {orderType === "DINE_IN" ? (
                          <div className="space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <OutlinedTextField
                                label="Table"
                                value={tableNumber}
                                onChange={setTableNumber}
                                options={
                                  restaurantTables.length > 0
                                    ? restaurantTables.map((t) => ({ value: t, label: t }))
                                    : [{ value: "", label: "No tables added" }]
                                }
                              />
                              <OutlinedTextField
                                label="Server"
                                value={waiterName}
                                onChange={setWaiterName}
                                options={
                                  servers.length > 0
                                    ? servers.map((w) => ({ value: w, label: w }))
                                    : [{ value: "", label: "No servers added" }]
                                }
                              />
                            </div>

                            {canManageInventory && (
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-md-on-surface-variant">
                                  {restaurantTables.length} tables · {servers.length} servers
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setManageFloorOpen((prev) => !prev)}
                                  className="font-medium text-md-primary hover:underline"
                                >
                                  {manageFloorOpen ? "Done editing" : "+ Manage tables & servers"}
                                </button>
                              </div>
                            )}

                            {manageFloorOpen && canManageInventory && (
                              <div className="p-2.5 rounded-xl bg-md-surface-container-low border border-md-outline-variant/50 space-y-2.5 text-xs">
                                <div className="space-y-1.5">
                                  <div className="font-medium text-md-on-surface">Tables</div>
                                  <div className="flex gap-1.5">
                                    <CompactField
                                      value={newTableInput}
                                      onChange={setNewTableInput}
                                      placeholder="e.g. Table 1 or VIP-2"
                                      className="flex-1"
                                    />
                                    <Button
                                      type="button"
                                      variant="tonal"
                                      size="sm"
                                      onClick={() => void handleAddTable()}
                                    >
                                      Add
                                    </Button>
                                  </div>
                                  <div className="flex flex-wrap gap-1.5 pt-1">
                                    {restaurantTables.map((t) => (
                                      <span
                                        key={t}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-md-surface-container-lowest border border-md-outline-variant text-md-on-surface"
                                      >
                                        <span>{t}</span>
                                        <button
                                          type="button"
                                          aria-label={`Remove table ${t}`}
                                          onClick={() => void handleRemoveTable(t)}
                                          className="text-md-error hover:opacity-75"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                </div>

                                <div className="space-y-1.5 pt-2 border-t border-md-divider">
                                  <div className="font-medium text-md-on-surface">Servers</div>
                                  <div className="flex gap-1.5">
                                    <CompactField
                                      value={newServerInput}
                                      onChange={setNewServerInput}
                                      placeholder="e.g. Ahmed Ali"
                                      className="flex-1"
                                    />
                                    <Button
                                      type="button"
                                      variant="tonal"
                                      size="sm"
                                      onClick={() => void handleAddServer()}
                                    >
                                      Add
                                    </Button>
                                  </div>
                                  <div className="flex flex-wrap gap-1.5 pt-1">
                                    {servers.map((s) => (
                                      <span
                                        key={s}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-md-surface-container-lowest border border-md-outline-variant text-md-on-surface"
                                      >
                                        <span>{s}</span>
                                        <button
                                          type="button"
                                          aria-label={`Remove server ${s}`}
                                          onClick={() => void handleRemoveServer(s)}
                                          className="text-md-error hover:opacity-75"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 gap-2">
                            <OutlinedTextField
                              label="Customer"
                              value={customerName}
                              onChange={setCustomerName}
                            />
                            <OutlinedTextField
                              label="Phone"
                              value={customerPhone}
                              onChange={setCustomerPhone}
                            />
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          {currentUser?.permissions.canApproveDiscounts && (
                            <OutlinedTextField
                              label="Discount (PKR)"
                              type="number"
                              mono
                              value={discountAmount || ""}
                              placeholder="0"
                              onChange={(v) =>
                                setDiscountAmount(Math.max(0, Number(v) || 0))
                              }
                            />
                          )}
                          <OutlinedTextField
                            label="Buyer NTN / CNIC"
                            mono
                            value={buyerNtnCnic}
                            placeholder="Optional"
                            onChange={setBuyerNtnCnic}
                          />
                        </div>

                        {praConfig.serviceChargePercent > 0 && (
                          <Switch
                            checked={includeServiceCharge}
                            onChange={setIncludeServiceCharge}
                            label={`Service charge (${praConfig.serviceChargePercent}%)`}
                          />
                        )}

                        <div className="text-[11px] text-md-on-surface-variant flex justify-between px-1 font-mono tabular-nums">
                          <span>Cash ({praConfig.cashTaxRate}%): PKR {cashComparison.grandTotal.toLocaleString()}</span>
                          <span>Card ({praConfig.cardTaxRate}%): PKR {cardComparison.grandTotal.toLocaleString()}</span>
                        </div>
                      </div>
                    )}
                  </div>
                </Card>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* SALES ORDERS & PRA FISCAL REGISTER                              */}
          {/* =============================================================== */}
          {activeNav === "sales" && (
            <div className="space-y-4">
              <PageHeader
                title="Sales orders & PRA register"
                subtitle={`${totalOrderCount.toLocaleString()} recorded sale${totalOrderCount === 1 ? "" : "s"} · Confirmed POS receipts, KOT history & PRA e-IMS`}
                actions={
                  <>
                    <Button
                      variant="outlined"
                      icon={<Download className="w-4 h-4" strokeWidth={1.8} />}
                      onClick={exportPRACsv}
                    >
                      Export PRA CSV
                    </Button>
                    <Button
                      variant="filled"
                      icon={<Plus className="w-4 h-4" strokeWidth={1.8} />}
                      onClick={() => setActiveNav("pos")}
                    >
                      New POS sale
                    </Button>
                  </>
                }
              />

              {/* Server-backed Search, Date Range & Status Filter Bar */}
              <Card className="p-3.5! space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="w-4 h-4 text-md-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={salesSearch}
                      onChange={(e) => setSalesSearch(e.target.value)}
                      placeholder="Search invoice #, PRA #, or customer…"
                      className="w-full h-9 pl-9 pr-8 rounded-xl bg-md-surface-container-low border border-md-outline-variant/70 text-xs text-md-on-surface placeholder:text-md-on-surface-variant/70 focus:outline-none focus:border-md-primary"
                    />
                    {salesSearch && (
                      <button
                        type="button"
                        onClick={() => setSalesSearch("")}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-md-on-surface-variant hover:text-md-on-surface hover:bg-md-surface-container-high"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: "ALL", label: "All time" },
                        { id: "TODAY", label: "Today" },
                        { id: "7D", label: "7 days" },
                        { id: "30D", label: "30 days" },
                        { id: "CUSTOM", label: "Custom" },
                      ] as const
                    ).map((preset) => (
                      <FilterChip
                        key={preset.id}
                        label={preset.label}
                        selected={salesDateRange === preset.id}
                        onClick={() => setSalesDateRange(preset.id)}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-md-divider">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-md-on-surface-variant mr-1">
                      Status:
                    </span>
                    {(
                      [
                        { id: "ALL", label: "All" },
                        { id: "CONFIRMED", label: "Confirmed" },
                        { id: "VOIDED", label: "Voided" },
                        ...(resolveFiscalMode(praConfig) === "CLOUD_API"
                          ? [{ id: "PRA_PENDING" as const, label: "PRA Pending" }]
                          : []),
                      ] as const
                    ).map((st) => (
                      <FilterChip
                        key={st.id}
                        label={st.label}
                        selected={salesStatusFilter === st.id}
                        onClick={() => setSalesStatusFilter(st.id)}
                      />
                    ))}
                  </div>

                  {salesDateRange === "CUSTOM" && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <label className="flex items-center gap-1.5 text-md-on-surface-variant">
                        <span>From</span>
                        <input
                          type="date"
                          value={salesFromDate}
                          onChange={(e) => setSalesFromDate(e.target.value)}
                          className="h-8 px-2.5 rounded-lg bg-md-surface-container-low border border-md-outline-variant/70 text-xs text-md-on-surface focus:outline-none focus:border-md-primary"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-md-on-surface-variant">
                        <span>To</span>
                        <input
                          type="date"
                          value={salesToDate}
                          onChange={(e) => setSalesToDate(e.target.value)}
                          className="h-8 px-2.5 rounded-lg bg-md-surface-container-low border border-md-outline-variant/70 text-xs text-md-on-surface focus:outline-none focus:border-md-primary"
                        />
                      </label>
                    </div>
                  )}

                  {(salesQueryParams.isActive || salesStatusFilter !== "ALL") && (
                    <Button
                      variant="text"
                      size="sm"
                      onClick={() => {
                        setSalesSearch("");
                        setSalesDateRange("ALL");
                        setSalesFromDate("");
                        setSalesToDate("");
                        setSalesStatusFilter("ALL");
                      }}
                    >
                      Clear filters
                    </Button>
                  )}
                </div>
              </Card>

              <Card className="p-0! overflow-hidden">
                {salesFilterLoading && salesFilteredItems === null ? (
                  <div className="p-8 text-center text-xs text-md-on-surface-variant">
                    Searching sales register…
                  </div>
                ) : displayedSalesOrders.length === 0 ? (
                  <div className="p-6">
                    <EmptyState
                      title={
                        salesQueryParams.isActive || salesStatusFilter !== "ALL"
                          ? "No matching sales found"
                          : "No sales orders yet"
                      }
                      subtitle={
                        salesQueryParams.isActive || salesStatusFilter !== "ALL"
                          ? "Try adjusting your search term, date range, or status filter."
                          : "Complete a sale in POS Terminal to see confirmed orders, tax breakdowns, and PRA receipts here."
                      }
                    />
                  </div>
                ) : (
                <div className="overflow-x-auto">
                  <table className="md-table w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-md-divider bg-md-surface-container-low/60 text-xs font-medium text-md-on-surface-variant">
                        <th className="py-3.5 px-4">Order #</th>
                        <th className="py-3.5 px-4">PRA Fiscal Invoice #</th>
                        <th className="py-3.5 px-4">Customer / Table</th>
                        <th className="py-3.5 px-4">Payment</th>
                        <th className="py-3.5 px-4 text-right">PRA GST</th>
                        <th className="py-3.5 px-4 text-right">Total</th>
                        <th className="py-3.5 px-4 text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-md-divider">
                      {displayedSalesOrders.map((ord) => (
                        <tr
                          key={ord.id}
                          className="hover:bg-md-surface-container-low transition"
                        >
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-1.5 flex-wrap font-mono font-medium text-md-primary">
                              <span className={ord.isVoided ? "line-through opacity-60" : ""}>
                                {ord.invoiceNumber}
                              </span>
                              {ord.isVoided ? (
                                <StatusChip label="VOIDED" variant="error" />
                              ) : (
                                <StatusChip label="CONFIRMED" variant="success" />
                              )}
                            </div>
                            <div className="text-[11px] text-md-on-surface-variant mt-0.5 tabular-nums">
                              {new Date(ord.createdAt).toLocaleString()}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs text-md-on-surface-variant">
                            {ord.praInvoiceNumber}
                          </td>
                          <td className="py-3.5 px-4 font-medium">
                            {ord.customerName || ord.tableNumber || "Walk-in"}
                          </td>
                          <td className="py-3.5 px-4">
                            <StatusChip
                              label={ord.paymentMethod}
                              variant="primary"
                            />
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                            PKR {ord.taxBreakdown.totalSalesTax.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-medium tabular-nums">
                            PKR {ord.taxBreakdown.grandTotal.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              {!ord.isVoided &&
                                (ord.praSyncStatus === "PENDING_OFFLINE" ||
                                  ord.praSyncStatus === "FAILED") &&
                                resolveFiscalMode(praConfig) === "CLOUD_API" && (
                                  <Button
                                    variant="outlined"
                                    size="sm"
                                    disabled={retryingPraOrderId === ord.id}
                                    onClick={() => handleRetryPraOrder(ord.id)}
                                  >
                                    {retryingPraOrderId === ord.id
                                      ? "Syncing…"
                                      : "Retry PRA"}
                                  </Button>
                                )}
                              {!ord.isVoided &&
                                currentUser.role === "ADMIN" && (
                                  <Button
                                    variant="outlined"
                                    size="sm"
                                    disabled={voidingOrderId === ord.id}
                                    onClick={() => void handleVoidOrder(ord)}
                                  >
                                    {voidingOrderId === ord.id ? "Voiding…" : "Void"}
                                  </Button>
                                )}
                              <Button
                                variant="tonal"
                                size="sm"
                                onClick={() => setActiveReceiptOrder(ord)}
                              >
                                Receipt & QR
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                )}
                {salesQueryParams.isActive ? (
                  salesFilteredCursor && (
                    <div className="flex items-center justify-between gap-3 p-4 border-t border-md-divider text-xs text-md-on-surface-variant">
                      <span>
                        Showing {displayedSalesOrders.length.toLocaleString()} matching sale
                        {displayedSalesOrders.length === 1 ? "" : "s"}
                        {salesFilterLoading ? " · Updating…" : ""}
                      </span>
                      <Button
                        variant="tonal"
                        size="sm"
                        disabled={loadingMore !== null}
                        onClick={() => void loadMoreFilteredSales()}
                      >
                        {loadingMore === "orders" ? "Loading…" : "Load more"}
                      </Button>
                    </div>
                  )
                ) : (
                  renderLoadMore("orders", orders.length, totalOrderCount)
                )}
              </Card>
            </div>
          )}

          {/* =============================================================== */}
          {/* SEPARATED RESTAURANT MENU & MATERIAL STOCK                      */}
          {/* =============================================================== */}
          {activeNav === "inventory" && (
            <div className="space-y-6">
              <PageHeader
                title={
                  inventoryTab === "MENU"
                    ? "Restaurant menu"
                    : "Material stock"
                }
                subtitle={
                  inventoryTab === "MENU"
                    ? "Add dishes, categories, prices, and photos (no stock tracking required)"
                    : "Track raw materials, ingredients, supplies, and reorder thresholds"
                }
                actions={
                  <>
                    <SegmentedButton
                      value={inventoryTab}
                      onChange={(tab) => setInventoryTab(tab)}
                      options={[
                        { value: "MENU", label: `Menu (${products.length})` },
                        {
                          value: "STOCK",
                          label: `Material Stock (${stockMonitor.length})`,
                        },
                      ]}
                    />
                    {canManageInventory && (
                      <Button
                        variant="tonal"
                        icon={<Upload className="w-4 h-4" />}
                        onClick={() =>
                          setImportKind(inventoryTab === "MENU" ? "products" : "stock")
                        }
                      >
                        {inventoryTab === "MENU" ? "Import items" : "Import stock"}
                      </Button>
                    )}
                  </>
                }
              />

              {inventoryTab === "MENU" ? (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                  {canManageInventory && (
                    <Card className="xl:col-span-4 space-y-4 h-fit">
                      <div className="flex items-center justify-between">
                        <h2 className="text-base font-semibold text-md-on-surface">
                          {editingProductId
                            ? `Edit item (#${newProdCode})`
                            : "New menu item"}
                        </h2>
                        {editingProductId && (
                          <Button
                            variant="text"
                            size="sm"
                            onClick={cancelEditingProduct}
                          >
                            Cancel
                          </Button>
                        )}
                      </div>

                      <form onSubmit={handleAddProduct} className="space-y-4">
                        <OutlinedTextField
                          label="Item name"
                          required
                          placeholder="e.g. Chicken Biryani"
                          value={newProdName}
                          onChange={setNewProdName}
                        />

                        <div className="grid grid-cols-2 gap-3">
                          <OutlinedTextField
                            label="Category"
                            placeholder="e.g. Mains, BBQ, Drinks"
                            value={newProdCategory}
                            onChange={setNewProdCategory}
                          />
                          <OutlinedTextField
                            label="Code"
                            mono
                            placeholder="Auto"
                            value={newProdCode}
                            onChange={setNewProdCode}
                          />
                        </div>

                        <VariantsEditor rows={newProdVariants} onChange={setNewProdVariants} />

                        <OutlinedTextField
                          label="Kitchen section"
                          value={newProdStation}
                          onChange={(v) => setNewProdStation(v as KitchenStation | "AUTO")}
                          options={[
                            { value: "AUTO", label: `Automatic (${kitchenStationLabel(guessStation(newProdCategory, "RESTAURANT"))})` },
                            ...KITCHEN_STATION_OPTIONS,
                          ]}
                          helperText="Which kitchen ticket the item prints on."
                        />

                        <div className="p-3.5 rounded-xl bg-md-surface-container-low space-y-2.5">
                          <label className="text-xs font-medium text-md-on-surface-variant block">
                            Dish photo (file or URL)
                          </label>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleNewProdImageFile}
                            className="w-full text-xs text-md-on-surface-variant file:mr-3 file:py-1.5 file:px-3.5 file:rounded-full file:border-0 file:text-xs file:font-medium file:bg-md-secondary-container file:text-md-on-secondary-container hover:file:bg-md-primary-container"
                          />
                          <CompactField
                            value={newProdImageUrl}
                            onChange={setNewProdImageUrl}
                            placeholder="Or paste image URL (https://…)"
                            className="w-full"
                          />
                        </div>

                        <Button type="submit" variant="filled" className="w-full">
                          {editingProductId ? "Save changes" : "Add to menu"}
                        </Button>
                      </form>
                    </Card>
                  )}

                  <Card
                    className={`${
                      canManageInventory ? "xl:col-span-8" : "xl:col-span-12"
                    } p-0! overflow-hidden`}
                  >
                    {products.length === 0 ? (
                      <div className="p-6">
                        <EmptyState
                          icon={<Package className="w-6 h-6" />}
                          title="No menu items yet"
                          subtitle={
                            canManageInventory
                              ? "Add dishes one at a time with the form, or bring in your whole menu from a spreadsheet in one go."
                              : "Ask a manager to add menu items. They will show up here and on the POS screen."
                          }
                          action={
                            canManageInventory ? (
                              <Button
                                icon={<Upload className="w-4 h-4" />}
                                onClick={() => setImportKind("products")}
                              >
                                Import from spreadsheet
                              </Button>
                            ) : undefined
                          }
                        />
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="md-table w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-md-divider bg-md-surface-container-low/60 text-xs font-medium text-md-on-surface-variant">
                              <th className="py-3.5 px-4">Photo</th>
                              <th className="py-3.5 px-3">Code</th>
                              <th className="py-3.5 px-3">Dish &amp; Category</th>
                              <th className="py-3.5 px-3">Kitchen</th>
                              <th className="py-3.5 px-3">Price</th>
                              <th className="py-3.5 px-4 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-md-divider">
                            {products.map((p) => (
                              <tr
                                key={p.id}
                                className="hover:bg-md-surface-container-low transition"
                              >
                                <td className="py-3 px-4">
                                  {p.imageUrl ? (
                                    <img
                                      src={p.imageUrl}
                                      alt={p.name}
                                      className="w-12 h-9 rounded-lg object-cover border border-md-outline-variant"
                                    />
                                  ) : (
                                    <div className="w-12 h-9 rounded-lg bg-md-surface-container-high flex items-center justify-center text-md-on-surface-variant">
                                      <ImageIcon className="w-4 h-4" />
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3 font-mono font-medium text-md-primary">
                                  #{p.code}
                                </td>
                                <td className="py-3 px-3">
                                  <div className="font-medium text-md-on-surface">
                                    {p.name}
                                  </div>
                                  <div className="text-xs text-md-on-surface-variant">
                                    {p.category}
                                  </div>
                                </td>
                                <td className="py-3 px-3">
                                  <StatusChip
                                    label={kitchenStationLabel(p.kitchenStation)}
                                    variant="primary"
                                  />
                                </td>
                                <td className="py-3 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                                  {formatPriceRange(p.variants)}
                                  {p.variants.length > 1 && (
                                    <div className="font-sans text-[11px] text-md-on-surface-variant">
                                      {p.variants.length} sizes
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="inline-flex items-center gap-1">
                                    {canManageInventory && (
                                      <Button
                                        variant="icon"
                                        aria-label="Edit item"
                                        onClick={() => startEditingProduct(p)}
                                        className="w-9! h-9!"
                                      >
                                        <Pencil className="w-4 h-4" strokeWidth={1.8} />
                                      </Button>
                                    )}
                                    {canArchiveInventory && (
                                      <Button
                                        variant="icon"
                                        aria-label="Archive item"
                                        onClick={() =>
                                          setPendingConfirm({
                                            title: `Remove "${p.name}"?`,
                                            message:
                                              "It disappears from the menu and the POS screen. Past sales and invoices keep it, and the change is recorded in the audit log.",
                                            confirmLabel: "Remove item",
                                            onConfirm: () => void handleDeleteProduct(p.id, p.name),
                                          })
                                        }
                                        className="w-9! h-9!"
                                      >
                                        <Trash2 className="w-4 h-4" strokeWidth={1.8} />
                                      </Button>
                                    )}
                                    {!canManageInventory && !canArchiveInventory && (
                                      <span className="text-xs text-md-on-surface-variant">
                                        Read-only
                                      </span>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                  {canManageInventory && (
                    <Card className="xl:col-span-4 space-y-4 h-fit">
                      <div className="flex items-center justify-between">
                        <h2 className="text-base font-semibold text-md-on-surface">
                          {editingStockId ? "Edit material stock" : "Add raw material"}
                        </h2>
                        {editingStockId && (
                          <Button
                            variant="text"
                            size="sm"
                            onClick={() => {
                              setEditingStockId(null);
                              setNewStockName("");
                              setNewStockSku("");
                              setNewStockQty("0");
                              setNewStockTarget("25");
                              setNewStockUnit("Kg");
                            }}
                          >
                            Cancel
                          </Button>
                        )}
                      </div>

                      <form onSubmit={handleSaveStockItem} className="space-y-4">
                        <OutlinedTextField
                          label="Material name"
                          required
                          placeholder="e.g. Basmati Rice, Cooking Oil"
                          value={newStockName}
                          onChange={setNewStockName}
                        />
                        <div className="grid grid-cols-2 gap-3">
                          <OutlinedTextField
                            label="SKU / Code"
                            mono
                            placeholder="MAT-01"
                            value={newStockSku}
                            onChange={setNewStockSku}
                          />
                          <OutlinedTextField
                            label="Unit"
                            placeholder="Kg, Ltr, Tins"
                            value={newStockUnit}
                            onChange={setNewStockUnit}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <OutlinedTextField
                            label="Current qty"
                            type="number"
                            required
                            value={newStockQty}
                            onChange={setNewStockQty}
                          />
                          <OutlinedTextField
                            label="Reorder target"
                            type="number"
                            required
                            value={newStockTarget}
                            onChange={setNewStockTarget}
                          />
                        </div>
                        <Button type="submit" variant="filled" className="w-full">
                          {editingStockId ? "Save material" : "Add material"}
                        </Button>
                      </form>
                    </Card>
                  )}

                  <Card
                    className={`${
                      canManageInventory ? "xl:col-span-8" : "xl:col-span-12"
                    } p-0! overflow-hidden`}
                  >
                    {stockMonitor.length === 0 ? (
                      <div className="p-6">
                        <EmptyState
                          icon={<Package className="w-6 h-6" />}
                          title="No material stock entries yet"
                          subtitle={
                            canManageInventory
                              ? "Track ingredients and supplies so you know when to reorder. Add them with the form, or import a stock list."
                              : "Ask a manager to add raw materials and supplies to track."
                          }
                          action={
                            canManageInventory ? (
                              <Button
                                icon={<Upload className="w-4 h-4" />}
                                onClick={() => setImportKind("stock")}
                              >
                                Import stock list
                              </Button>
                            ) : undefined
                          }
                        />
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="md-table w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-md-divider bg-md-surface-container-low/60 text-xs font-medium text-md-on-surface-variant">
                              <th className="py-3.5 px-4">SKU</th>
                              <th className="py-3.5 px-3">Material</th>
                              <th className="py-3.5 px-3">Level</th>
                              <th className="py-3.5 px-3 text-right">Qty on Hand</th>
                              <th className="py-3.5 px-4 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-md-divider">
                            {stockMonitor.map((stk) => {
                              const pct = stk.reorderTarget > 0
                                ? Math.round((stk.currentQty / stk.reorderTarget) * 100)
                                : 0;
                              return (
                                <tr
                                  key={stk.id}
                                  className="hover:bg-md-surface-container-low transition"
                                >
                                  <td className="py-3.5 px-4 font-mono text-xs text-md-primary font-medium">
                                    {stk.sku}
                                  </td>
                                  <td className="py-3.5 px-3 font-medium text-md-on-surface">
                                    {stk.name}
                                  </td>
                                  <td className="py-3.5 px-3 w-44">
                                    <div className="space-y-1">
                                      <ProgressBar
                                        value={stk.currentQty}
                                        max={stk.reorderTarget}
                                      />
                                      <div className="text-[11px] font-mono text-md-on-surface-variant">
                                        {pct}% of {stk.reorderTarget} {stk.unit}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-3 text-right font-mono tabular-nums">
                                    {stk.currentQty} {stk.unit}
                                  </td>
                                  <td className="py-3.5 px-4 text-right">
                                    <div className="inline-flex items-center gap-1">
                                      {canManageInventory && (
                                        <>
                                          <Button
                                            variant="tonal"
                                            size="sm"
                                            onClick={() =>
                                              void handleAdjustStockQty(stk.id, -1)
                                            }
                                            className="px-2.5!"
                                          >
                                            -1
                                          </Button>
                                          <Button
                                            variant="tonal"
                                            size="sm"
                                            onClick={() =>
                                              void handleAdjustStockQty(stk.id, 1)
                                            }
                                            className="px-2.5!"
                                          >
                                            +1
                                          </Button>
                                          <Button
                                            variant="icon"
                                            aria-label="Edit material"
                                            onClick={() => {
                                              setEditingStockId(stk.id);
                                              setNewStockName(stk.name);
                                              setNewStockSku(stk.sku);
                                              setNewStockQty(String(stk.currentQty));
                                              setNewStockTarget(
                                                String(stk.reorderTarget)
                                              );
                                              setNewStockUnit(stk.unit);
                                            }}
                                            className="w-9! h-9!"
                                          >
                                            <Pencil className="w-4 h-4" strokeWidth={1.8} />
                                          </Button>
                                        </>
                                      )}
                                      {canArchiveInventory && (
                                        <Button
                                          variant="icon"
                                          aria-label="Remove material"
                                          onClick={() =>
                                            setPendingConfirm({
                                              title: `Remove "${stk.name}"?`,
                                              message:
                                                "It stops being tracked in material stock. The removal is recorded in the audit log.",
                                              confirmLabel: "Remove material",
                                              onConfirm: () =>
                                                void handleDeleteStockItem(stk.id, stk.name),
                                            })
                                          }
                                          className="w-9! h-9!"
                                        >
                                          <Trash2 className="w-4 h-4" strokeWidth={1.8} />
                                        </Button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* PEOPLE, STAFF PROFILES & FLOOR OPS (TABLES & SERVERS)           */}
          {/* =============================================================== */}
          {activeNav === "hr" && (
            <div className="space-y-6" ref={(el) => {
              if (el && canManageUsers && !el.dataset.sessionsLoaded) {
                el.dataset.sessionsLoaded = "1";
                void loadStaffSessionCounts();
              }
            }}>
              <PageHeader
                title="People, staff & floor team"
                subtitle="Add or remove Manager/Cashier PIN profiles, dining tables, and floor servers"
              />

              {canManageUsers && renderStaffProfilesSection(false)}

              {canManageInventory && renderFloorOpsSection()}
            </div>
          )}

          {/* =============================================================== */}
          {/* ACCOUNTING & DOUBLE-ENTRY KHATA LEDGER (SUPER ADMIN ONLY)       */}
          {/* =============================================================== */}
          {activeNav === "purchasing" && (
            <PurchasingView
              businessName={tenant?.branding?.displayName || tenant?.name || praConfig.restaurantName || "Our business"}
              newOrderSignal={newPurchaseOrderSignal}
              onShowSnackbar={notifySaved}
              onStockChanged={() => void fetchScopedState()}
              onOpenOrdersCount={setOpenPurchaseOrders}
              onOpenSupplierLedger={canViewLedger ? () => setActiveNav("accounting") : undefined}
            />
          )}

          {activeNav === "accounting" &&
            (!canViewLedger ? (
              <Card>
                <EmptyState
                  title="Owner / Super Admin authorization required"
                  subtitle="Ledger journals, Khata balances, and supplier payables are restricted to Owner / Super Admin profiles."
                />
              </Card>
            ) : (
            <div className="space-y-6">
              <PageHeader
                title="Accounting & double-entry ledger"
                subtitle="Append-only financial journal, customer receivables, supplier payables, and PRA tax calculator"
              />

              {/* Totals Row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-2xl p-5 bg-md-success-container text-md-on-success-container">
                  <div className="text-xs font-medium">
                    Customer receivables (Khata)
                  </div>
                  <div className="text-[22px] leading-[28px] font-normal font-mono tabular-nums mt-1">
                    PKR {totalReceivables.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-2xl p-5 bg-md-error-container text-md-on-error-container">
                  <div className="text-xs font-medium">Supplier payables</div>
                  <div className="text-[22px] leading-[28px] font-normal font-mono tabular-nums mt-1">
                    PKR {totalPayables.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-2xl p-5 bg-md-primary-container text-md-on-primary-container">
                  <div className="text-xs font-medium">
                    Posted double-entry vouchers
                  </div>
                  <div className="text-[22px] leading-[28px] font-normal font-mono tabular-nums mt-1">
                    {totalLedgerCount.toLocaleString()} entries
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left 5 Cols: Party Accounts */}
                <div className="lg:col-span-5 space-y-5">
                  <Card className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-semibold text-md-on-surface">
                        Party accounts
                      </h2>
                      <div className="flex gap-1.5">
                        {(["ALL", "CUSTOMER", "SUPPLIER"] as const).map((t) => (
                          <FilterChip
                            key={t}
                            label={t}
                            selected={ledgerPartyFilter === t}
                            onClick={() => setLedgerPartyFilter(t)}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2.5 max-h-80 overflow-y-auto p-[5px]">
                      {parties
                        .filter(
                          (p) =>
                            ledgerPartyFilter === "ALL" ||
                            p.type === ledgerPartyFilter
                        )
                        .map((party) => (
                          <div
                            key={party.id}
                            onClick={() => setSelectedPartyId(party.id)}
                            className={`p-3.5 rounded-2xl border-0 cursor-pointer transition-colors duration-200 ${
                              selectedPartyId === party.id
                                ? "bg-md-primary-container/45 ring-2 ring-md-primary/60 shadow-xs"
                                : "bg-md-surface-container-low hover:bg-md-surface-container-high/70"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-sm text-md-on-surface">
                                {party.name}
                              </span>
                              <div className="flex items-center gap-1">
                                <StatusChip
                                  label={party.type}
                                  variant={
                                    party.type === "CUSTOMER"
                                      ? "success"
                                      : "warning"
                                  }
                                />
                                <Button
                                  variant="icon"
                                  aria-label="Edit party"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startEditingParty(party);
                                  }}
                                  className="w-8! h-8!"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </Button>
                                <Button
                                  variant="icon"
                                  aria-label="Archive party"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteParty(party.id, party.name);
                                  }}
                                  className="w-8! h-8!"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </div>
                            <div className="flex items-center justify-between mt-1 text-xs">
                              <span className="text-md-on-surface-variant">
                                {party.phone}
                              </span>
                              <span className="font-mono font-medium tabular-nums">
                                {party.currentBalance >= 0
                                  ? `Receivable: PKR ${party.currentBalance.toLocaleString()}`
                                  : `Payable: PKR ${Math.abs(
                                      party.currentBalance
                                    ).toLocaleString()}`}
                              </span>
                            </div>
                          </div>
                        ))}
                    </div>
                  </Card>

                  <Card className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold text-md-on-surface">
                        {editingPartyId ? "Edit party account" : "New party account"}
                      </h3>
                      {editingPartyId && (
                        <Button
                          variant="text"
                          size="sm"
                          onClick={cancelEditingParty}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                    <form onSubmit={handleCreateParty} className="space-y-4">
                      <OutlinedTextField
                        label="Party or company name"
                        required
                        value={newPartyName}
                        onChange={setNewPartyName}
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <OutlinedTextField
                          label="Account type"
                          value={newPartyType}
                          onChange={(v) => setNewPartyType(v as PartyType)}
                          options={[
                            { value: "CUSTOMER", label: "Customer" },
                            { value: "SUPPLIER", label: "Supplier" },
                            { value: "EXPENSE_HEAD", label: "Expense" },
                          ]}
                        />
                        <OutlinedTextField
                          label="Phone"
                          value={newPartyPhone}
                          onChange={setNewPartyPhone}
                        />
                      </div>
                      <OutlinedTextField
                        label="Balance (PKR)"
                        type="number"
                        value={newPartyOpening}
                        onChange={setNewPartyOpening}
                      />
                      <Button type="submit" variant="filled" className="w-full">
                        {editingPartyId ? "Save account" : "Create account"}
                      </Button>
                    </form>
                  </Card>
                </div>

                {/* Right 7 Cols: Post Voucher + Journal Table */}
                <div className="lg:col-span-7 space-y-5">
                  <Card className="space-y-4">
                    <h2 className="text-base font-semibold text-md-on-surface">
                      Post balanced journal voucher
                    </h2>
                    <form onSubmit={handlePostVoucher} className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <OutlinedTextField
                          label="Party account"
                          value={selectedPartyId}
                          onChange={setSelectedPartyId}
                          options={parties.map((p) => ({
                            value: p.id,
                            label: p.name,
                          }))}
                        />
                        <OutlinedTextField
                          label="Voucher type"
                          value={voucherType}
                          onChange={(v) =>
                            setVoucherType(v as typeof voucherType)
                          }
                          options={[
                            {
                              value: "CUSTOMER_RECEIPT",
                              label: "Customer receipt",
                            },
                            {
                              value: "SUPPLIER_BILL",
                              label: "Supplier bill (GRN)",
                            },
                            {
                              value: "SUPPLIER_PAYMENT",
                              label: "Supplier payout",
                            },
                            {
                              value: "EXPENSE_VOUCHER",
                              label: "Petty expense",
                            },
                          ]}
                        />
                        <OutlinedTextField
                          label="Amount (PKR)"
                          type="number"
                          required
                          value={voucherAmount}
                          onChange={setVoucherAmount}
                        />
                      </div>
                      <div className="flex gap-3">
                        <div className="flex-1">
                          <OutlinedTextField
                            label="Narration / reference"
                            value={voucherDesc}
                            onChange={setVoucherDesc}
                          />
                        </div>
                        <Button type="submit" variant="filled" size="lg">
                          Post voucher
                        </Button>
                      </div>
                    </form>
                  </Card>

                  <Card className="p-0! overflow-hidden">
                    <div className="p-4 border-b border-md-divider">
                      <h3 className="text-base font-semibold text-md-on-surface">
                        Double-entry ledger statement
                      </h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="md-table w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-md-divider bg-md-surface-container-low/60 text-xs font-medium text-md-on-surface-variant">
                            <th className="py-3 px-4">Voucher #</th>
                            <th className="py-3 px-3">Party</th>
                            <th className="py-3 px-3">Description</th>
                            <th className="py-3 px-3 text-right">Debit</th>
                            <th className="py-3 px-3 text-right">Credit</th>
                            <th className="py-3 px-3 text-right">Balance</th>
                            <th className="py-3 px-4 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-md-divider">
                          {ledger.map((entry) => (
                            <tr
                              key={entry.id}
                              className="hover:bg-md-surface-container-low"
                            >
                              <td className="py-3 px-4 font-mono font-medium text-md-primary">
                                {entry.voucherNo}
                              </td>
                              <td className="py-3 px-3 font-medium">
                                {entry.partyName}
                              </td>
                              <td className="py-3 px-3 text-xs text-md-on-surface-variant">
                                {entry.description}
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums">
                                {entry.debit > 0
                                  ? entry.debit.toLocaleString()
                                  : "-"}
                              </td>
                              <td className="py-3 px-3 text-right font-mono tabular-nums">
                                {entry.credit > 0
                                  ? entry.credit.toLocaleString()
                                  : "-"}
                              </td>
                              <td className="py-3 px-3 text-right font-mono font-medium tabular-nums">
                                PKR {entry.balanceAfter.toLocaleString()}
                              </td>
                              <td className="py-3 px-4 text-right">
                                {entry.isReversed ? (
                                  <StatusChip
                                    label={`Reversed${entry.reversedByVoucherNo ? ` · ${entry.reversedByVoucherNo}` : ""}`}
                                    variant="neutral"
                                  />
                                ) : entry.paymentMode === "REVERSAL_NOTE" || entry.reversesEntryId ? (
                                  <StatusChip label="Reversal" variant="neutral" />
                                ) : (
                                  <Button
                                    variant="tonal"
                                    size="sm"
                                    onClick={() =>
                                      handleReverseEntry(
                                        entry.id,
                                        entry.voucherNo
                                      )
                                    }
                                  >
                                    Reverse
                                  </Button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {renderLoadMore("ledger", ledger.length, totalLedgerCount)}
                  </Card>
                </div>
              </div>
            </div>
            ))}

          {/* =============================================================== */}
          {/* REPORTS, Z-CLOSING & SALES TAX CALCULATOR                       */}
          {/* =============================================================== */}
          {activeNav === "reports" && (
            <div className="space-y-6">
              <PageHeader
                title="Reports, Z-closing & PRA tax simulator"
                subtitle={`Shift drawer reconciliation, fiscal period locking, and Cash (${praConfig.cashTaxRate}%) vs Card (${praConfig.cardTaxRate}%) tax calculator`}
              />

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Cashier Shift Reconciliation */}
                <Card className="lg:col-span-6 space-y-4">
                  {(() => {
                    const openShift = cashierShifts.find((s) => s.status === "OPEN");
                    const closedShifts = cashierShifts.filter((s) => s.status === "CLOSED").slice(0, 5);
                    return (
                      <>
                        <div className="flex items-center justify-between">
                          <h2 className="text-base font-semibold text-md-on-surface">
                            Cashier shift &amp; drawer reconciliation
                          </h2>
                          <StatusChip
                            label={openShift ? "Shift OPEN" : "No Shift Open"}
                            variant={openShift ? "success" : "neutral"}
                          />
                        </div>

                        {openShift ? (
                          <div className="space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                              <div className="p-3.5 rounded-2xl bg-md-surface-container-low">
                                <div className="text-xs text-md-on-surface-variant">
                                  Opening float
                                </div>
                                <div className="font-mono font-medium tabular-nums mt-1">
                                  PKR {(openShift.openingFloatMinor / 100).toLocaleString()}
                                </div>
                              </div>
                              <div className="p-3.5 rounded-2xl bg-md-surface-container-low">
                                <div className="text-xs text-md-on-surface-variant">
                                  Cash sales
                                </div>
                                <div className="font-mono font-medium tabular-nums mt-1">
                                  PKR {(openShift.cashSalesMinor / 100).toLocaleString()}
                                </div>
                              </div>
                              <div className="p-3.5 rounded-2xl bg-md-primary-container text-md-on-primary-container">
                                <div className="text-xs">Expected cash</div>
                                <div className="font-mono font-semibold tabular-nums mt-1">
                                  PKR {(openShift.expectedClosingCashMinor / 100).toLocaleString()}
                                </div>
                              </div>
                            </div>

                            {openShift.countedClosingCashMinor !== undefined && (
                              <div className="p-3.5 rounded-2xl bg-md-surface-container-low flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="text-md-on-surface-variant">
                                  Last count:{" "}
                                  <strong className="font-mono text-md-on-surface">
                                    PKR {(openShift.countedClosingCashMinor / 100).toLocaleString()}
                                  </strong>
                                </span>
                                <StatusChip
                                  label={`Variance: ${(openShift.varianceMinor || 0) >= 0 ? "+" : ""}PKR ${((openShift.varianceMinor || 0) / 100).toLocaleString()}`}
                                  variant={
                                    (openShift.varianceMinor || 0) === 0
                                      ? "success"
                                      : "warning"
                                  }
                                />
                              </div>
                            )}

                            <form
                              onSubmit={(e) => void handleReconcileShift(e, false)}
                              className="space-y-3"
                            >
                              <OutlinedTextField
                                label="Counted physical cash (PKR)"
                                type="number"
                                value={countedCashInput}
                                onChange={setCountedCashInput}
                              />
                              <div className="flex flex-wrap gap-2">
                                <Button type="submit" variant="tonal">
                                  Record count
                                </Button>
                                <Button
                                  type="button"
                                  variant="filled"
                                  onClick={(e) => void handleReconcileShift(e, true)}
                                >
                                  Close shift (Z-Report)
                                </Button>
                              </div>
                            </form>
                          </div>
                        ) : (
                          <form onSubmit={handleOpenShift} className="space-y-4">
                            <p className="text-xs text-md-on-surface-variant">
                              No cashier register shift is open yet. Enter an opening cash drawer float to track register sales and Z-closing variance.
                            </p>
                            <div className="flex flex-wrap items-end gap-3">
                              <div className="flex-1 min-w-[180px]">
                                <OutlinedTextField
                                  label="Opening float (PKR)"
                                  type="number"
                                  value={openingFloatInput}
                                  onChange={setOpeningFloatInput}
                                />
                              </div>
                              <Button type="submit" variant="filled" size="lg">
                                Open shift
                              </Button>
                            </div>
                          </form>
                        )}

                        {closedShifts.length > 0 && (
                          <div className="pt-3 border-t border-md-divider space-y-2">
                            <div className="text-xs font-semibold text-md-on-surface-variant">
                              Recent closed shifts
                            </div>
                            <div className="space-y-1.5">
                              {closedShifts.map((s) => (
                                <div
                                  key={s.id}
                                  className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl bg-md-surface-container-low"
                                >
                                  <span className="text-md-on-surface-variant">
                                    {s.closedAt ? new Date(s.closedAt).toLocaleString() : s.openedBy}
                                  </span>
                                  <span className="font-mono text-md-on-surface">
                                    Counted PKR {((s.countedClosingCashMinor ?? 0) / 100).toLocaleString()} (Var:{" "}
                                    {(s.varianceMinor ?? 0) >= 0 ? "+" : ""}
                                    PKR {((s.varianceMinor ?? 0) / 100).toLocaleString()})
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </Card>

                {/* Sales Tax Calculator */}
                <Card className="lg:col-span-6 space-y-4">
                  <h2 className="text-base font-semibold text-md-on-surface">
                    PRA sales tax calculator (Cash {praConfig.cashTaxRate}% vs Card{" "}
                    {praConfig.cardTaxRate}%)
                  </h2>
                  <div className="grid grid-cols-2 gap-3">
                    <OutlinedTextField
                      label="Gross bill amount (PKR)"
                      type="number"
                      value={calcAmount}
                      onChange={(v) => setCalcAmount(Number(v) || 0)}
                    />
                    <OutlinedTextField
                      label="Discount (PKR)"
                      type="number"
                      value={calcDiscount}
                      onChange={(v) => setCalcDiscount(Number(v) || 0)}
                    />
                  </div>
                  {(() => {
                    const net = Math.max(0, calcAmount - calcDiscount);
                    const cashTax = Math.round(
                      net * (praConfig.cashTaxRate / 100)
                    );
                    const cardTax = Math.round(
                      net * (praConfig.cardTaxRate / 100)
                    );
                    return (
                      <div className="grid grid-cols-2 gap-3 text-sm tabular-nums">
                        <div className="p-4 rounded-2xl bg-md-surface-container-low space-y-1">
                          <div className="text-xs font-medium text-md-on-surface-variant">
                            Cash ({praConfig.cashTaxRate}% GST)
                          </div>
                          <div className="text-lg font-mono font-medium">
                            PKR {(net + cashTax).toLocaleString()}
                          </div>
                          <div className="text-xs text-md-on-surface-variant">
                            Tax: PKR {cashTax.toLocaleString()}
                          </div>
                        </div>
                        <div className="p-4 rounded-2xl bg-md-primary-container text-md-on-primary-container space-y-1">
                          <div className="text-xs font-medium">
                            Card ({praConfig.cardTaxRate}% GST)
                          </div>
                          <div className="text-lg font-mono font-semibold">
                            PKR {(net + cardTax).toLocaleString()}
                          </div>
                          <div className="text-xs">
                            Saves PKR {(cashTax - cardTax).toLocaleString()}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </Card>

                {/* Fiscal Period Lock Management (Super Admin) */}
                {canViewLedger && (
                  <Card className="lg:col-span-12 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-base font-semibold text-md-on-surface">
                          Fiscal period locks
                        </h2>
                        <p className="text-xs text-md-on-surface-variant mt-0.5">
                          Locking a fiscal month blocks backdated POS bills, vouchers, and reversals in that period.
                        </p>
                      </div>
                      <StatusChip label={`${fiscalPeriods.length} periods`} variant="primary" />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {fiscalPeriods.map((fp) => (
                        <div
                          key={fp.periodKey}
                          className="p-3.5 rounded-xl bg-md-surface-container-low flex items-center justify-between gap-3"
                        >
                          <div>
                            <div className="text-sm font-medium text-md-on-surface">
                              {fp.label}
                            </div>
                            <div className="text-xs font-mono text-md-on-surface-variant">
                              {fp.periodKey} · {fp.isLocked ? `Locked by ${fp.lockedBy || "Admin"}` : "Open for postings"}
                            </div>
                          </div>
                          <Button
                            variant={fp.isLocked ? "tonal" : "outlined"}
                            size="sm"
                            onClick={() => void handleToggleFiscalPeriod(fp.periodKey)}
                          >
                            {fp.isLocked ? "Unlock period" : "Lock period"}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* SETTINGS, SAAS BILLING, PRA e-IMS, JWT, POSTGRES & AUDIT LOG    */}
          {/* =============================================================== */}
          {activeNav === "settings" && (
            <div className="space-y-6">
              <PageHeader
                title="Settings, SaaS billing & PRA configuration"
                subtitle="Manage your organization subscription plan, Supabase PostgreSQL connection, Punjab Revenue Authority e-IMS, and audit logs"
              />

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    {
                      id: "SAAS_SUBSCRIPTION",
                      label: "Plan & billing",
                      visible: true,
                    },
                    {
                      id: "PRA_INTEGRATION",
                      label: "PRA tax integration",
                      visible: canManagePra,
                    },
                    {
                      id: "BUSINESS_PROFILE",
                      label: "Business name & logo",
                      visible: canManagePra,
                    },
                    {
                      id: "TAX_RULES",
                      label: "Tax rules",
                      visible: canManagePra,
                    },
                    {
                      id: "MONGODB_DATABASE",
                      label: "Database",
                      visible: false,
                    },
                    {
                      id: "RESTAURANT_PROFILES",
                      label: "Staff roles & profiles",
                      visible: canManageUsers,
                    },
                    {
                      id: "ERP_AUDIT_COMPLIANCE",
                      label: "Audit trail",
                      visible: canViewLedger,
                    },
                    {
                      id: "SESSION_JWT_MANAGER",
                      label: "Signed-in devices",
                      visible: true,
                    },
                    {
                      id: "APPEARANCE",
                      label: "Appearance",
                      visible: true,
                    },
                  ] as const
                )
                  .filter((tab) => tab.visible)
                  .map((tab) => (
                    <FilterChip
                      key={tab.id}
                      label={tab.label}
                      selected={settingsSubTab === tab.id}
                      onClick={() => setSettingsSubTab(tab.id)}
                    />
                  ))}
              </div>

              {settingsSubTab === "SAAS_SUBSCRIPTION" && (
                <div className="space-y-6">
                  <Card className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h2 className="text-base font-semibold text-md-on-surface">
                            {tenant?.name || "StackLyra Workspace"}
                          </h2>
                          <StatusChip
                            label={`Plan: ${(
                              tenant?.planId || "enterprise"
                            ).toUpperCase()}`}
                            variant="primary"
                          />
                          <StatusChip
                            label={tenant?.status || "ACTIVE"}
                            variant={
                              tenant?.status === "SUSPENDED"
                                ? "error"
                                : tenant?.status === "PAST_DUE"
                                ? "warning"
                                : "success"
                            }
                          />
                        </div>
                        <p className="text-xs text-md-on-surface-variant font-mono mt-1">
                          Workspace Slug: {tenant?.slug || "stacklyra"} · Tenant
                          ID: {tenant?.id || "ten-stacklyra"} · Invoice Prefix:{" "}
                          {tenant?.invoicePrefix || "SL"}
                        </p>
                      </div>
                      <div className="text-right text-xs text-md-on-surface-variant">
                        <div>Primary Domain: erp.stacklyra.com</div>
                        <div>Marketing &amp; Checkout: stacklyra.com</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="p-4 rounded-2xl bg-md-surface-container-low space-y-1.5">
                        <div className="text-xs text-md-on-surface-variant">
                          Staff seat quota
                        </div>
                        <div className="text-base font-mono font-semibold text-md-on-surface">
                          {users.length} /{" "}
                          {(tenant?.subscription?.maxSeats || 9999) > 500
                            ? "Unlimited"
                            : tenant?.subscription?.maxSeats}
                        </div>
                        <ProgressBar
                          value={users.length}
                          max={Math.min(
                            tenant?.subscription?.maxSeats || 15,
                            100
                          )}
                        />
                      </div>

                      <div className="p-4 rounded-2xl bg-md-surface-container-low space-y-1.5">
                        <div className="text-xs text-md-on-surface-variant">
                          Catalog items quota
                        </div>
                        <div className="text-base font-mono font-semibold text-md-on-surface">
                          {products.length} /{" "}
                          {(tenant?.subscription?.maxProducts || 99999) > 5000
                            ? "Unlimited"
                            : tenant?.subscription?.maxProducts}
                        </div>
                        <ProgressBar
                          value={products.length}
                          max={Math.min(
                            tenant?.subscription?.maxProducts || 150,
                            500
                          )}
                        />
                      </div>

                      <div className="p-4 rounded-2xl bg-md-surface-container-low space-y-1.5">
                        <div className="text-xs text-md-on-surface-variant">
                          Current billing period end
                        </div>
                        <div className="text-sm font-mono font-medium text-md-on-surface">
                          {tenant?.subscription?.currentPeriodEnd
                            ? new Date(
                                tenant.subscription.currentPeriodEnd
                              ).toLocaleDateString()
                            : "Active Annual"}
                        </div>
                        <div className="text-[11px] text-md-on-surface-variant">
                          Webhook endpoint: /api/saas/webhooks/billing
                        </div>
                      </div>
                    </div>

                    {isSuperAdmin && (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                        {Object.values(SAAS_PLANS).map((plan) => {
                          const isCurrent = tenant?.planId === plan.planId;
                          return (
                            <div
                              key={plan.planId}
                              className={`p-4 rounded-2xl flex flex-col justify-between gap-3 ${
                                isCurrent
                                  ? "bg-md-primary-container/45 ring-2 ring-md-primary"
                                  : "bg-md-surface-container-low"
                              }`}
                            >
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="font-semibold text-sm text-md-on-surface">
                                    {plan.name}
                                  </span>
                                  <span className="font-mono text-xs text-md-primary font-semibold">
                                    PKR {plan.monthlyPricePkr.toLocaleString()}/mo
                                  </span>
                                </div>
                                <p className="text-xs text-md-on-surface-variant">
                                  {plan.tagline}
                                </p>
                                <div className="text-[11px] font-mono text-md-on-surface-variant pt-1">
                                  Seats:{" "}
                                  {plan.maxSeats > 500
                                    ? "Unlimited"
                                    : plan.maxSeats}{" "}
                                  · Items:{" "}
                                  {plan.maxProducts > 5000
                                    ? "Unlimited"
                                    : plan.maxProducts}
                                </div>
                              </div>
                              {isCurrent ? (
                                <Button variant="tonal" size="sm" disabled>
                                  Current Active Plan
                                </Button>
                              ) : (
                                <a
                                  href={`mailto:billing@stacklyra.com?subject=${encodeURIComponent(`Upgrade workspace ${tenant?.slug || ""} to ${plan.name}`)}`}
                                  className="inline-flex items-center justify-center h-9 px-4 rounded-full text-xs font-semibold bg-md-surface-container-lowest border border-md-outline-variant text-md-on-surface hover:bg-md-surface-container-high transition-colors"
                                >
                                  Contact billing for {plan.name}
                                </a>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </Card>

                </div>
              )}

              {settingsSubTab === "PRA_INTEGRATION" && canManagePra && (() => {
                const activeAuthority = resolveFiscalAuthority(praConfig);
                const activeMode = resolveFiscalMode(praConfig);
                const isCloudReady =
                  activeMode === "CLOUD_API" &&
                  Boolean(praConfig.posId?.trim()) &&
                  Boolean(praConfig.hasApiToken || praConfig.apiToken?.trim());
                const isLocalReady =
                  activeMode === "LOCAL_IMS" && Boolean(praConfig.posId?.trim());
                const statusLabel = isCloudReady
                  ? `${activeAuthority === "FBR_PAKISTAN" ? "FBR" : "PRA"} Cloud Live`
                  : isLocalReady
                  ? "Local IMS (Windows :8524)"
                  : activeMode === "SIMULATED"
                  ? "Sandbox Preview"
                  : "Setup Incomplete";
                const statusVariant =
                  isCloudReady || isLocalReady
                    ? "success"
                    : activeMode === "SIMULATED"
                    ? "neutral"
                    : "warning";

                return (
                <Card className="space-y-5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-md-on-surface">
                        PRA Punjab &amp; FBR Pakistan e-IMS Fiscal Integration
                      </h2>
                      <p className="text-xs text-md-on-surface-variant mt-0.5">
                        Connect your restaurant or retail branch directly via PRAL/FBR Cloud API or your counter PC&apos;s local PRA IMS.exe service.
                      </p>
                    </div>
                    <StatusChip label={statusLabel} variant={statusVariant} />
                  </div>

                  <form onSubmit={handleSavePraConfig} className="space-y-5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-md-on-surface-variant">
                          Tax Authority
                        </label>
                        <SegmentedButton
                          value={activeAuthority}
                          onChange={(nextAuth) => {
                            const prevDefault = defaultCloudEndpointForAuthority(activeAuthority);
                            const nextDefault = defaultCloudEndpointForAuthority(nextAuth);
                            const shouldUpdateUrl =
                              !praConfig.imsEndpointUrl ||
                              praConfig.imsEndpointUrl.trim() === prevDefault;
                            setPraConfig({
                              ...praConfig,
                              fiscalAuthority: nextAuth,
                              imsEndpointUrl: shouldUpdateUrl
                                ? nextDefault
                                : praConfig.imsEndpointUrl,
                            });
                          }}
                          options={[
                            { value: "PRA_PUNJAB", label: "PRA Punjab" },
                            { value: "FBR_PAKISTAN", label: "FBR Pakistan" },
                          ]}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-md-on-surface-variant">
                          Fiscalization Mode
                        </label>
                        <SegmentedButton
                          value={activeMode}
                          onChange={(nextMode) =>
                            setPraConfig({
                              ...praConfig,
                              integrationMode: nextMode,
                              praLiveMode: nextMode !== "SIMULATED",
                            })
                          }
                          options={[
                            { value: "SIMULATED", label: "Simulated" },
                            { value: "CLOUD_API", label: "Cloud API" },
                            { value: "LOCAL_IMS", label: "Local IMS" },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <OutlinedTextField
                        label="Branch / Outlet Name"
                        value={praConfig.branchName}
                        placeholder="e.g. Main Branch, Gujranwala"
                        onChange={(v) => setPraConfig({ ...praConfig, branchName: v })}
                      />
                      <OutlinedTextField
                        label={`Official ${activeAuthority === "FBR_PAKISTAN" ? "FBR" : "PRA"} POS ID (Numeric)`}
                        mono
                        value={praConfig.posId}
                        placeholder="e.g. 172692"
                        onChange={(v) => setPraConfig({ ...praConfig, posId: v })}
                      />
                      <OutlinedTextField
                        label="Business NTN / PNTN"
                        mono
                        value={praConfig.ntn}
                        placeholder="e.g. P1538087-4"
                        onChange={(v) => setPraConfig({ ...praConfig, ntn: v })}
                      />
                      <OutlinedTextField
                        label="Sales Tax Registration (STRN)"
                        mono
                        value={praConfig.strn}
                        placeholder="e.g. 32-77-8761-123-45"
                        onChange={(v) => setPraConfig({ ...praConfig, strn: v })}
                      />
                      <OutlinedTextField
                        label="Retail GST Rate (%)"
                        type="number"
                        mono
                        value={praConfig.retailTaxRate}
                        onChange={(v) =>
                          setPraConfig({
                            ...praConfig,
                            retailTaxRate: Math.max(0, Math.min(100, Number(v) || 0)),
                          })
                        }
                      />
                      <OutlinedTextField
                        label="Mandatory POS Service Fee (PKR)"
                        type="number"
                        mono
                        value={praConfig.posServiceFeePkr ?? 0}
                        helperText="Set to 1 for standard PKR 1 FBR/PRA POS fee, or 0 to omit."
                        onChange={(v) =>
                          setPraConfig({
                            ...praConfig,
                            posServiceFeePkr: Math.max(0, Math.min(100, Math.round(Number(v) || 0))),
                          })
                        }
                      />

                      {activeMode === "CLOUD_API" && (
                        <>
                          <div className="sm:col-span-2">
                            <OutlinedTextField
                              label={`${activeAuthority === "FBR_PAKISTAN" ? "FBR" : "PRAL"} Cloud API Endpoint (HTTPS)`}
                              mono
                              value={
                                praConfig.imsEndpointUrl ||
                                defaultCloudEndpointForAuthority(activeAuthority)
                              }
                              helperText="Server-to-server HTTPS dispatch from StackLyra Cloud (works on all web, tablet & Windows devices)."
                              onChange={(v) =>
                                setPraConfig({ ...praConfig, imsEndpointUrl: v })
                              }
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <OutlinedTextField
                              label={`${activeAuthority === "FBR_PAKISTAN" ? "FBR" : "PRA / PRAL"} Cloud API Bearer Token`}
                              type="password"
                              mono
                              value={praConfig.apiToken}
                              placeholder={
                                praConfig.hasApiToken
                                  ? "Encrypted on server (leave blank to keep)"
                                  : "Paste Bearer token issued by PRA / PRAL / FBR"
                              }
                              helperText={
                                praConfig.hasApiToken
                                  ? "AES-256-GCM encrypted at rest on the server (write-only)."
                                  : "Required for Cloud API mode."
                              }
                              onChange={(v) =>
                                setPraConfig({ ...praConfig, apiToken: v })
                              }
                            />
                          </div>
                        </>
                      )}

                      {activeMode === "LOCAL_IMS" && (
                        <div className="sm:col-span-2 space-y-2">
                          <OutlinedTextField
                            label="Local PRA / FBR IMS.exe Endpoint URL"
                            mono
                            value={praConfig.localImsUrl || LOCAL_IMS_ENDPOINT}
                            helperText="Called directly by the StackLyra Windows POS App on your counter PC. Works offline; no Bearer token needed."
                            onChange={(v) =>
                              setPraConfig({ ...praConfig, localImsUrl: v })
                            }
                          />
                        </div>
                      )}
                    </div>

                    {praTestChecks && (
                      <div className="rounded-2xl border border-md-outline-variant bg-md-surface-container-low p-3.5 space-y-2 text-xs">
                        <div className="font-semibold text-md-on-surface">
                          Fiscal Connection Check
                        </div>
                        {praTestChecks.map((c) => (
                          <div
                            key={c.label}
                            className="flex items-start justify-between gap-3"
                          >
                            <span className="font-medium text-md-on-surface">
                              {c.ok ? "✓" : "✕"} {c.label}
                            </span>
                            <span
                              className={
                                c.ok
                                  ? "text-md-on-surface-variant font-mono text-right"
                                  : "text-md-error font-mono text-right"
                              }
                            >
                              {c.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center gap-3 flex-wrap">
                      <Button type="submit" variant="filled">
                        Save fiscal settings
                      </Button>
                      <Button
                        type="button"
                        variant="tonal"
                        disabled={praTesting}
                        onClick={handleTestPraConnection}
                      >
                        {praTesting ? "Testing…" : "Test saved connection"}
                      </Button>
                    </div>
                  </form>
                </Card>
                );
              })()}

              {settingsSubTab === "TAX_RULES" && canManagePra && (
                <Card className="space-y-5">
                  <h2 className="text-base font-semibold text-md-on-surface">
                    Sales tax tariff & service charge rules
                  </h2>
                  <form onSubmit={handleSavePraConfig} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <OutlinedTextField
                        label="Cash GST rate (%)"
                        type="number"
                        value={praConfig.cashTaxRate}
                        onChange={(v) =>
                          setPraConfig({ ...praConfig, cashTaxRate: Number(v) })
                        }
                      />
                      <OutlinedTextField
                        label="Card / Digital GST rate (%)"
                        type="number"
                        value={praConfig.cardTaxRate}
                        onChange={(v) =>
                          setPraConfig({ ...praConfig, cardTaxRate: Number(v) })
                        }
                      />
                      <OutlinedTextField
                        label="Service charge (%)"
                        type="number"
                        value={praConfig.serviceChargePercent}
                        onChange={(v) =>
                          setPraConfig({
                            ...praConfig,
                            serviceChargePercent: Number(v),
                          })
                        }
                      />
                    </div>
                    <Button type="submit" variant="filled">
                      Update tax rules
                    </Button>
                  </form>
                </Card>
              )}

              {settingsSubTab === "SESSION_JWT_MANAGER" && (
                <SignedInDevices onSignOutHere={handleLogoutSession} onNotify={notifySaved} />
              )}

              {settingsSubTab === "SESSION_JWT_MANAGER" && (
                <Card className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-md-on-surface">
                        This session
                      </h2>
                      <p className="text-xs text-md-on-surface-variant flex items-center gap-1.5 flex-wrap">
                        <span>
                          Session ID:{" "}
                          <span className="font-mono break-all">
                            {showSessionId
                              ? activeSession?.sessionId || "—"
                              : activeSession?.sessionId
                              ? `••••••${activeSession.sessionId.slice(-4)}`
                              : "—"}
                          </span>
                        </span>
                        {activeSession?.sessionId && (
                          <button
                            type="button"
                            onClick={() => setShowSessionId((prev) => !prev)}
                            className="text-md-primary hover:underline font-medium"
                          >
                            {showSessionId ? "Hide" : "Reveal"}
                          </button>
                        )}
                        <span>
                          · Holder: {activeSession?.userName} ({activeSession?.userRole})
                        </span>
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="tonal" onClick={handleRefreshSession}>
                        Stay signed in longer
                      </Button>
                      <Button variant="filled" onClick={handleLogoutSession}>
                        Sign out
                      </Button>
                    </div>
                  </div>
                </Card>
              )}

              {settingsSubTab === "MONGODB_DATABASE" && canManagePra && (
                <Card className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-md-on-surface">
                      Supabase PostgreSQL &amp; Drizzle ORM configuration
                    </h2>
                    <StatusChip
                      label={
                        mongoConfig.dbName ||
                        "postgres (Supabase Transaction Pooler :6543)"
                      }
                      variant={mongoConfig.enabled ? "success" : "primary"}
                    />
                  </div>
                  <div className="p-3.5 rounded-xl bg-md-surface-container-low text-xs text-md-on-surface-variant space-y-1">
                    <div>{mongoConfig.lastStatus}</div>
                    <div className="text-[11px] opacity-80">
                      Multi-tenant isolation is enforced via composite{" "}
                      <code className="font-mono">(tenant_id, id)</code> keys
                      and transaction-scoped{" "}
                      <code className="font-mono">
                        SET LOCAL app.current_tenant
                      </code>{" "}
                      in Supabase PostgreSQL.
                    </div>
                  </div>
                  <form onSubmit={handleSaveMongoConfig} className="space-y-4">
                    <div className="grid grid-cols-1 gap-4">
                      <OutlinedTextField
                        label="Supabase PostgreSQL Connection URI (DATABASE_URL)"
                        mono
                        value={mongoConfig.uri}
                        onChange={(v) =>
                          setMongoConfig({ ...mongoConfig, uri: v })
                        }
                      />
                    </div>
                    <Button type="submit" variant="filled">
                      Test &amp; save Supabase PostgreSQL connection
                    </Button>
                  </form>
                </Card>
              )}

              {settingsSubTab === "RESTAURANT_PROFILES" &&
                canManageUsers &&
                renderStaffProfilesSection(true)}

              {settingsSubTab === "ERP_AUDIT_COMPLIANCE" && canViewLedger && (
                <Card className="p-0! overflow-hidden">
                  <div className="p-4 border-b border-md-divider">
                    <h2 className="text-base font-semibold text-md-on-surface">
                      Immutable domain audit trail ({totalAuditCount.toLocaleString()}{" "}
                      records)
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="md-table w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-md-divider bg-md-surface-container-low/60 text-xs font-medium text-md-on-surface-variant">
                          <th className="py-3 px-4">Time</th>
                          <th className="py-3 px-3">Module</th>
                          <th className="py-3 px-3">Action</th>
                          <th className="py-3 px-3">Actor</th>
                          <th className="py-3 px-4">Summary</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-md-divider">
                        {immutableAuditLogs.map((aud) => (
                          <tr key={aud.id}>
                            <td className="py-3 px-4 font-mono text-xs text-md-on-surface-variant">
                              {new Date(aud.timestamp).toLocaleTimeString()}
                            </td>
                            <td className="py-3 px-3">
                              <StatusChip label={aud.module} variant="primary" />
                            </td>
                            <td className="py-3 px-3 font-mono text-xs">
                              {aud.action}
                            </td>
                            <td className="py-3 px-3 text-xs font-medium">
                              {aud.actorName} ({aud.actorRole})
                            </td>
                            <td className="py-3 px-4 text-xs text-md-on-surface-variant">
                              {aud.summary}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {renderLoadMore("audit", immutableAuditLogs.length, totalAuditCount)}
                </Card>
              )}
              {settingsSubTab === "BUSINESS_PROFILE" && canManagePra && (
                <BusinessBrandingCard
                  tenant={tenant}
                  onSaved={(t) => setTenant(t)}
                  notify={notifySaved}
                />
              )}

              {settingsSubTab === "APPEARANCE" && (
                <div className="space-y-5">
                  <Card>
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h2 className="font-display text-lg font-bold text-md-on-surface">
                          Display Mode
                        </h2>
                        <p className="text-xs text-md-on-surface-variant mt-0.5">
                          Switch between Light, Dark, or your device&apos;s OS preference. Your brand color scheme adapts automatically to both modes.
                        </p>
                      </div>
                      <ThemeSelector />
                    </div>
                  </Card>

                  <TenantThemeColorsCard
                    tenant={tenant}
                    canEdit={canManagePra}
                    onTenantUpdated={(nextTenant) => {
                      setTenant(nextTenant);
                      saveWorkspaceCache({ tenant: nextTenant });
                    }}
                    onNotify={notifySaved}
                  />
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* ABOUT, VERSIONING & CREATOR SOCIALS                             */}
          {/* =============================================================== */}
          {activeNav === "about" && <AboutView />}
          </div>
        </main>

        <Dialog
          open={passwordResetFor !== null}
          onClose={() => setPasswordResetFor(null)}
          dismissible={!passwordResetBusy}
          size="sm"
          icon={<KeyRound className="w-5 h-5" />}
          title={passwordResetFor ? `New password for ${passwordResetFor.name}` : ""}
          description="They'll be signed out everywhere and must use this password next time. Give it to them privately."
          footer={
            <>
              <Button variant="text" onClick={() => setPasswordResetFor(null)} disabled={passwordResetBusy}>
                Cancel
              </Button>
              <Button
                disabled={passwordResetBusy || passwordResetValue.length < 8}
                onClick={async () => {
                  if (!passwordResetFor) return;
                  setPasswordResetBusy(true);
                  const done = await handleResetStaffPassword(passwordResetFor.id, passwordResetFor.name, passwordResetValue);
                  setPasswordResetBusy(false);
                  if (done) setPasswordResetFor(null);
                }}
              >
                {passwordResetBusy ? "Saving…" : "Set password"}
              </Button>
            </>
          }
        >
          <OutlinedTextField
            label="New password (min 8)"
            type="password"
            value={passwordResetValue}
            onChange={setPasswordResetValue}
          />
        </Dialog>

        <Dialog
          open={pendingConfirm !== null}
          onClose={() => setPendingConfirm(null)}
          size="sm"
          icon={<Trash2 className="w-5 h-5" />}
          title={pendingConfirm?.title || ""}
          description={pendingConfirm?.message}
          footer={
            <>
              <Button variant="text" onClick={() => setPendingConfirm(null)}>
                Cancel
              </Button>
              <Button
                className="bg-md-error! text-md-surface!"
                onClick={() => {
                  pendingConfirm?.onConfirm();
                  setPendingConfirm(null);
                }}
              >
                {pendingConfirm?.confirmLabel || "Confirm"}
              </Button>
            </>
          }
        />

        {canManageInventory && (
          <BulkImportDialog
            open={importKind !== null}
            kind={importKind || "products"}
            onClose={() => setImportKind(null)}
            defaultSegment={tenant?.segment === "RETAIL" ? "RETAIL" : "RESTAURANT"}
            existingProducts={products}
            existingStock={stockMonitor}
            onImported={handleBulkImported}
          />
        )}
      </div>

      {/* Command Palette (Ctrl + K) */}
      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onNavigate={(key) => setActiveNav(key as ERPNavKey)}
        products={products}
        orders={orders}
        parties={parties}
        userRole={currentUser.role}
      />

      {/* Material 3 Bottom-Left Snackbar */}
      <Snackbar
        message={snackbarMessage}
        onClose={() => setSnackbarMessage("")}
      />

      {/* 80mm Thermal Receipt, KOT & PRA JSON Modal */}
      <ReceiptModal
        order={activeReceiptOrder}
        praConfig={praConfig}
        logoUrl={tenant?.branding?.logoDataUrl}
        businessName={tenant?.branding?.displayName}
        onClose={() => setActiveReceiptOrder(null)}
      />
    </div>
  );
}
