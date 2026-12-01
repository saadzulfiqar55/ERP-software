import type { TenantBranding } from "@/lib/types";

/** Largest logo accepted, as a data URL string (~110 KB of image). The browser resizes to 256 px first. */
export const MAX_LOGO_DATA_URL_LENGTH = 150_000;
export const MAX_DISPLAY_NAME_LENGTH = 60;

// Raster formats only: SVG can carry scripts and external references.
const LOGO_PATTERN = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export class BrandingInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrandingInputError";
  }
}

/**
 * Validates a branding update from the owner. `undefined` keeps a field as it is; an empty
 * string or null removes it (back to the StackLyra logo / the workspace name).
 */
export function applyBrandingUpdate(
  current: TenantBranding | undefined,
  update: { displayName?: unknown; logoDataUrl?: unknown }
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

  return next;
}
