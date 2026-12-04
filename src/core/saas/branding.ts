import type { TenantBranding, TenantThemeColors } from "@/lib/types";

/** Largest logo accepted, as a data URL string (~110 KB of image). The browser resizes to 256 px first. */
export const MAX_LOGO_DATA_URL_LENGTH = 150_000;
export const MAX_DISPLAY_NAME_LENGTH = 60;

// Raster formats only: SVG can carry scripts and external references.
const LOGO_PATTERN = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
// Strict 6-digit hex only: prevents CSS injection via custom theme colors.
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export class BrandingInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrandingInputError";
  }
}

function normalizeHexColor(raw: unknown, label: string): string | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return "";
  const str = String(raw).trim();
  if (!str) return "";
  if (!HEX_COLOR_PATTERN.test(str)) {
    throw new BrandingInputError(`${label} color must be a valid 6-digit hex code (e.g. #FF5B1F).`);
  }
  return str.toUpperCase();
}

/**
 * Validates a branding update from the owner. `undefined` keeps a field as it is; an empty
 * string or null removes it (back to the StackLyra logo / the workspace name / default theme).
 */
export function applyBrandingUpdate(
  current: TenantBranding | undefined,
  update: { displayName?: unknown; logoDataUrl?: unknown; themeColors?: unknown }
): TenantBranding {
  const next: TenantBranding = { ...(current || {}) };

  if (update.displayName !== undefined) {
    const name = String(update.displayName ?? "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (name.length > MAX_DISPLAY_NAME_LENGTH) {
      throw new BrandingInputError(`Keep the business name under ${MAX_DISPLAY_NAME_LENGTH} characters.`);
    }
    if (name) next.displayName = name;
    else delete next.displayName;
  }

  if (update.logoDataUrl !== undefined) {
    const logo = update.logoDataUrl === null ? "" : String(update.logoDataUrl);
    if (!logo) {
      delete next.logoDataUrl;
    } else {
      if (logo.length > MAX_LOGO_DATA_URL_LENGTH) {
        throw new BrandingInputError("That logo is too large. Use a smaller image (under 100 KB).");
      }
      if (!LOGO_PATTERN.test(logo)) {
        throw new BrandingInputError("Use a PNG, JPG or WebP image for the logo.");
      }
      next.logoDataUrl = logo;
    }
  }

  if (update.themeColors !== undefined) {
    if (update.themeColors === null) {
      delete next.themeColors;
    } else if (typeof update.themeColors === "object") {
      const rawColors = update.themeColors as Record<string, unknown>;
      const merged: TenantThemeColors = { ...(current?.themeColors || {}) };
      const primary = normalizeHexColor(rawColors.primary, "Main");
      const secondary = normalizeHexColor(rawColors.secondary, "Secondary");
      const tertiary = normalizeHexColor(rawColors.tertiary, "Tertiary");

      if (primary !== undefined) {
        if (primary) merged.primary = primary;
        else delete merged.primary;
      }
      if (secondary !== undefined) {
        if (secondary) merged.secondary = secondary;
        else delete merged.secondary;
      }
      if (tertiary !== undefined) {
        if (tertiary) merged.tertiary = tertiary;
        else delete merged.tertiary;
      }

      if (merged.primary || merged.secondary || merged.tertiary) {
        next.themeColors = merged;
      } else {
        delete next.themeColors;
      }
    } else {
      throw new BrandingInputError("Invalid theme color configuration.");
    }
  }

  return next;
}
