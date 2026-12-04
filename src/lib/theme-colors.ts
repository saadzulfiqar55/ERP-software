import type { TenantThemeColors } from "./types";

export const DEFAULT_TENANT_THEME_COLORS: Required<TenantThemeColors> = {
  primary: "#FF5B1F",
  secondary: "#0E1B3D",
  tertiary: "#6C53D8",
};

export interface BrandColorPreset {
  id: string;
  name: string;
  description: string;
  colors: Required<TenantThemeColors>;
}

export const BRAND_COLOR_PRESETS: BrandColorPreset[] = [
  {
    id: "stacklyra-default",
    name: "StackLyra Flame",
    description: "Default Flame Orange, Deep Navy & Lilac",
    colors: { primary: "#FF5B1F", secondary: "#0E1B3D", tertiary: "#6C53D8" },
  },
  {
    id: "royal-emerald",
    name: "Royal Emerald",
    description: "Fine dining & classic hospitality",
    colors: { primary: "#0F9D76", secondary: "#0F2922", tertiary: "#D97706" },
  },
  {
    id: "crimson-tandoor",
    name: "Crimson Tandoor",
    description: "Desi karahi, BBQ & fast-casual",
    colors: { primary: "#D93025", secondary: "#2B1418", tertiary: "#F59E0B" },
  },
  {
    id: "saffron-gold",
    name: "Saffron Gold",
    description: "Sweets, mithai & artisanal bakery",
    colors: { primary: "#D97706", secondary: "#291D0E", tertiary: "#0D9488" },
  },
  {
    id: "ocean-cobalt",
    name: "Ocean Cobalt",
    description: "Modern retail & supermarkets",
    colors: { primary: "#2563EB", secondary: "#0F1F44", tertiary: "#0EA5E9" },
  },
  {
    id: "plum-velvet",
    name: "Plum Velvet",
    description: "Cafés, roasteries & dessert bars",
    colors: { primary: "#7C3AED", secondary: "#24143D", tertiary: "#EC4899" },
  },
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(value: string | undefined | null): value is string {
  return typeof value === "string" && HEX_RE.test(value.trim());
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

/** Mixes `weight` (0..1) of `hexA` into `hexB`. */
function mixHex(hexA: string, hexB: string, weight: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weight));
  return rgbToHex(r1 * w + r2 * (1 - w), g1 * w + g2 * (1 - w), b1 * w + b2 * (1 - w));
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** WCAG 2.1 relative luminance (0 = black, 1 = white). */
function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Picks high-contrast foreground text (`#FFFFFF` or `#0E1B3D`) against `bgHex`. */
export function pickContrastText(bgHex: string): string {
  return relativeLuminance(bgHex) > 0.42 ? "#0E1B3D" : "#FFFFFF";
}

const MANAGED_CSS_VARS = [
  "--md-primary",
  "--md-on-primary",
  "--md-primary-strong",
  "--md-primary-container",
  "--md-on-primary-container",
  "--md-nav-active-icon",
  "--md-nav-active-ring",
  "--md-nav-active-shadow",
  "--md-card-shadow-hover",
  "--md-secondary",
  "--md-on-secondary",
  "--md-secondary-container",
  "--md-on-secondary-container",
  "--md-nav-active-bg",
  "--md-nav-active-text",
  "--md-tertiary",
  "--md-tertiary-container",
  "--md-on-tertiary-container",
] as const;

/**
 * Generates Material 3 Light or Dark CSS variable overrides from a tenant's
 * custom Main (primary), Secondary, and Tertiary hex brand colors.
 */
export function buildTenantCssVariables(
  colors: TenantThemeColors | undefined,
  mode: "light" | "dark"
): Record<string, string> {
  if (!colors) return {};
  const vars: Record<string, string> = {};
  const isDark = mode === "dark";

  if (isValidHexColor(colors.primary)) {
    const primary = colors.primary.trim().toUpperCase();
    // Slightly lift very dark primaries in dark mode so buttons stay crisp against #121824 cards.
    const effectivePrimary =
      isDark && relativeLuminance(primary) < 0.09 ? mixHex(primary, "#FFFFFF", 0.72) : primary;
    vars["--md-primary"] = effectivePrimary;
    vars["--md-on-primary"] = pickContrastText(effectivePrimary);
    vars["--md-primary-strong"] = isDark
      ? mixHex(effectivePrimary, "#FFFFFF", 0.85)
      : mixHex(effectivePrimary, "#000000", 0.86);
    vars["--md-primary-container"] = isDark
      ? mixHex(effectivePrimary, "#0A0D14", 0.28)
      : mixHex(effectivePrimary, "#FFFFFF", 0.16);
    vars["--md-on-primary-container"] = isDark
      ? mixHex(effectivePrimary, "#FFFFFF", 0.42)
      : mixHex(effectivePrimary, "#000000", 0.42);
    vars["--md-nav-active-icon"] = effectivePrimary;
    vars["--md-nav-active-ring"] = hexToRgba(effectivePrimary, isDark ? 0.55 : 0.25);
    vars["--md-card-shadow-hover"] = isDark
      ? `0 6px 18px -2px rgba(0, 0, 0, 0.6), inset 0 0 0 1px ${hexToRgba(effectivePrimary, 0.5)}`
      : `0 0 0 1px ${hexToRgba(effectivePrimary, 0.28)}, 0 4px 12px -2px rgba(14, 27, 61, 0.11)`;
    if (isDark) {
      vars["--md-nav-active-shadow"] = `0 2px 10px -1px rgba(0, 0, 0, 0.5), inset 0 0 0 1px ${hexToRgba(effectivePrimary, 0.52)}`;
    }
  }

  if (isValidHexColor(colors.secondary)) {
    const secondary = colors.secondary.trim().toUpperCase();
    const effectiveSecondary =
      isDark && relativeLuminance(secondary) < 0.05 ? mixHex(secondary, "#FFFFFF", 0.82) : secondary;
    vars["--md-secondary"] = effectiveSecondary;
    vars["--md-on-secondary"] = pickContrastText(effectiveSecondary);
    vars["--md-secondary-container"] = isDark
      ? mixHex(effectiveSecondary, "#121824", 0.42)
      : mixHex(effectiveSecondary, "#FFFFFF", 0.14);
    vars["--md-on-secondary-container"] = isDark
      ? mixHex(effectiveSecondary, "#FFFFFF", 0.2)
      : mixHex(effectiveSecondary, "#000000", 0.55);
    vars["--md-nav-active-bg"] = effectiveSecondary;
    vars["--md-nav-active-text"] = pickContrastText(effectiveSecondary);
  }

  if (isValidHexColor(colors.tertiary)) {
    const tertiary = colors.tertiary.trim().toUpperCase();
    const effectiveTertiary =
      isDark && relativeLuminance(tertiary) < 0.1 ? mixHex(tertiary, "#FFFFFF", 0.65) : tertiary;
    vars["--md-tertiary"] = effectiveTertiary;
    vars["--md-tertiary-container"] = isDark
      ? mixHex(effectiveTertiary, "#0A0D14", 0.28)
      : mixHex(effectiveTertiary, "#FFFFFF", 0.16);
    vars["--md-on-tertiary-container"] = isDark
      ? mixHex(effectiveTertiary, "#FFFFFF", 0.35)
      : mixHex(effectiveTertiary, "#000000", 0.42);
  }

  return vars;
}

/** Applies tenant color overrides to `document.documentElement` (and clears unused ones). */
export function applyTenantThemeColors(
  colors: TenantThemeColors | undefined,
  mode: "light" | "dark"
): void {
  if (typeof document === "undefined") return;
  const rootStyle = document.documentElement.style;
  const vars = buildTenantCssVariables(colors, mode);
  for (const key of MANAGED_CSS_VARS) {
    if (vars[key]) {
      rootStyle.setProperty(key, vars[key]);
    } else {
      rootStyle.removeProperty(key);
    }
  }
}

export function clearTenantThemeColors(): void {
  if (typeof document === "undefined") return;
  const rootStyle = document.documentElement.style;
  for (const key of MANAGED_CSS_VARS) {
    rootStyle.removeProperty(key);
  }
}
