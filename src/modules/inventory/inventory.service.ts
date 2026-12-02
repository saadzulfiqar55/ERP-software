import { appendAuditLog, DEFAULT_BRANCH_ID } from "@/core/audit";
import {
  assertTenantFeature,
  assertTenantProductQuota,
  assertTenantWriteActive,
} from "@/core/saas/entitlements";
import { DatabaseSchema } from "@/lib/db";
import { CartItem, Product, ProductVariant, UserProfile } from "@/lib/types";

const MAX_PRODUCT_VARIANTS = 12;

/**
 * Checks a menu item's sizes (Full/Half, Plate/Half plate, 1 KG/½ KG…): at least one, each
 * with a unique name and a positive price. Returns cleaned copies; throws a readable error.
 */
export function normalizeProductVariants(variants: unknown): ProductVariant[] {
  if (!Array.isArray(variants) || variants.length === 0) {
    throw new Error("Validation Error: add at least one size with a price.");
  }
  if (variants.length > MAX_PRODUCT_VARIANTS) {
    throw new Error(`Validation Error: an item can have at most ${MAX_PRODUCT_VARIANTS} sizes.`);
  }
  const seen = new Set<string>();
  return variants.map((raw, i) => {
    const v = (raw || {}) as Partial<ProductVariant>;
    const name = String(v.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name) throw new Error("Validation Error: every size needs a name.");
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`Validation Error: size "${name}" is listed twice.`);
    seen.add(key);
    const price = Number(v.price);
    if (!Number.isFinite(price) || price < 0 || price > 100_000_000) {
      throw new Error(`Validation Error: enter a valid price for "${name}".`);
    }
    const cost = Number(v.costPrice);
    return {
      ...v,
      id: String(v.id || `v-${Date.now()}-${i}`),
      name,
      price,
      costPrice: Number.isFinite(cost) && cost >= 0 ? cost : 0,
      priceMinor: Math.round(price * 100),
    };
  });
}

export class InsufficientStockError extends Error {
  constructor(productName: string, available: number, requested: number) {
    super(
      `Atomic Stock Guard: Insufficient stock for "${productName}" (Available: ${available}, Requested: ${requested}).`
    );
    this.name = "InsufficientStockError";
  }
}

const MAX_PRODUCT_IMAGE_DATA_URL_LENGTH = 320_000;
const SAFE_RASTER_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Validates product image URLs (blocks SVG XSS, javascript:, http://, and oversized blobs).
 */
export function assertSafeProductImageUrl(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const val = String(raw).trim();
  if (!val) return "";
  if (val.startsWith("data:")) {
    if (val.length > MAX_PRODUCT_IMAGE_DATA_URL_LENGTH) {
      throw new Error("Product image is too large (max ~240 KB). Use a smaller PNG, JPG, or WebP.");
    }
    if (!SAFE_RASTER_DATA_URL.test(val)) {
      throw new Error("Product images must be PNG, JPEG, or WebP (SVG data URLs are not allowed).");
    }
    return val;
  }
  if (val.length > 2048 || !/^https:\/\/[^\s]+$/i.test(val)) {
    throw new Error("Product image URL must be a valid https:// link or PNG/JPG/WebP image.");
  }
  return val;
}

export const InventoryService = {
  /**
   * Returns active (non-archived) products scoped to the active tenant
   */
  listActiveProducts(db: DatabaseSchema): Product[] {
    return db.products.filter((p) => !p.isArchived);
  },

  /**
   * Atomic Anti-Overselling Inventory Deduction
   */
  deductStockAtomic(
    txDb: DatabaseSchema,
    items: CartItem[],
    actor: UserProfile
  ): void {
    const tenantId = txDb.tenant.id;
    const qtyByProduct = new Map<string, number>();
    const qtyByVariant = new Map<string, number>();
    for (const item of items) {
      qtyByProduct.set(
        item.productId,
        (qtyByProduct.get(item.productId) || 0) + item.quantity
      );
      if (item.variantId) {
        const vKey = `${item.productId}::${item.variantId}`;
        qtyByVariant.set(vKey, (qtyByVariant.get(vKey) || 0) + item.quantity);
      }
    }

    for (const [productId, requestedQty] of qtyByProduct.entries()) {
      const product = txDb.products.find(
        (p) => p.id === productId && !p.isArchived
      );
      if (!product) {
        throw new Error(`Product "${productId}" was not found or has been archived.`);
      }

      if (product.segment === "RETAIL") {
        if (product.stockQty < requestedQty) {
          throw new InsufficientStockError(
            product.name,
            product.stockQty,
            requestedQty
          );
        }
        for (const variant of product.variants) {
          const reqVarQty = qtyByVariant.get(`${product.id}::${variant.id}`) || 0;
          if (
            reqVarQty > 0 &&
            typeof variant.stockQty === "number" &&
            Number.isFinite(variant.stockQty) &&
            variant.stockQty < reqVarQty
          ) {
            throw new InsufficientStockError(
              `${product.name} (${variant.name})`,
              variant.stockQty,
              reqVarQty
            );
          }
        }
      }
    }

    txDb.products = txDb.products.map((product) => {
      const requestedQty = qtyByProduct.get(product.id) || 0;
      if (requestedQty > 0 && product.segment === "RETAIL") {
        const nextStock = product.stockQty - requestedQty;
        const nextVariants = product.variants.map((variant) => {
          const reqVarQty = qtyByVariant.get(`${product.id}::${variant.id}`) || 0;
          if (reqVarQty > 0 && typeof variant.stockQty === "number" && Number.isFinite(variant.stockQty)) {
            return { ...variant, stockQty: Math.max(0, variant.stockQty - reqVarQty) };
          }
          return variant;
        });
        appendAuditLog(txDb, {
          tenantId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          module: "INVENTORY",
          action: "UPDATE",
          entityType: "ProductStock",
          entityId: product.id,
          summary: `Atomically deducted ${requestedQty} ${product.unit} of "${product.name}" (${product.stockQty} -> ${nextStock}).`,
        });
        return {
          ...product,
          tenantId,
          stockQty: nextStock,
          variants: nextVariants,
        };
      }
      return product;
    });
  },

  /**
   * Creates or updates a product in the tenant's catalog with plan quota enforcement
   */
  upsertProduct(
    txDb: DatabaseSchema,
    product: Product,
    isEdit: boolean,
    actor: UserProfile
  ): void {
    assertTenantFeature(
      txDb.tenant,
      "inventory_catalog",
      "Inventory & Menu Catalog"
    );

    const tenantId = txDb.tenant.id;
    if (!isEdit) {
      const activeCount = txDb.products.filter((p) => !p.isArchived).length;
      assertTenantProductQuota(txDb.tenant, activeCount);
    }

    if (!String(product.name || "").trim()) {
      throw new Error("Validation Error: the item needs a name.");
    }
    const safeImageUrl = assertSafeProductImageUrl(product.imageUrl);
    const existing = isEdit
      ? txDb.products.find((p) => p.id === product.id && p.tenantId === tenantId)
      : undefined;
    if (isEdit && !existing) {
      throw new Error("Product not found in this workspace.");
    }
    const enriched: Product = {
      ...product,
      imageUrl: safeImageUrl !== undefined ? safeImageUrl : existing?.imageUrl,
      variants: normalizeProductVariants(product.variants),
      tenantId,
      branchId: actor.branchId || DEFAULT_BRANCH_ID,
      // Editing a product cannot silently un-archive it or bypass catalog quotas
      isArchived: isEdit ? Boolean(existing?.isArchived) : false,
    };

    if (isEdit) {
      txDb.products = txDb.products.map((p) =>
        p.id === enriched.id ? enriched : p
      );
      appendAuditLog(txDb, {
        tenantId,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        module: "INVENTORY",
        action: "UPDATE",
        entityType: "Product",
        entityId: enriched.id,
        summary: `Updated menu item "${enriched.name}" (#${enriched.code}).`,
      });
    } else {
      txDb.products = [enriched, ...txDb.products];
      appendAuditLog(txDb, {
        tenantId,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        module: "INVENTORY",
        action: "CREATE",
        entityType: "Product",
        entityId: enriched.id,
        summary: `Created menu item "${enriched.name}" (#${enriched.code}).`,
      });
    }
  },

  /**
   * Soft-Archives a product (`isArchived: true`)
   */
  archiveProductSoft(
    txDb: DatabaseSchema,
    productId: string,
    actor: UserProfile
  ): void {
    assertTenantWriteActive(txDb.tenant);
    const tenantId = txDb.tenant.id;
    const target = txDb.products.find((p) => p.id === productId);
    if (!target) return;

    txDb.products = txDb.products.map((p) =>
      p.id === productId
        ? { ...p, isArchived: true, archivedAt: new Date().toISOString() }
        : p
    );

    appendAuditLog(txDb, {
      tenantId,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      module: "INVENTORY",
      action: "SOFT_ARCHIVE",
      entityType: "Product",
      entityId: productId,
      summary: `Soft-archived menu item "${target.name}" (#${target.code}). Historical order references preserved.`,
    });
  },
};
