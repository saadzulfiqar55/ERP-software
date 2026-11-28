# StackLyra UI Design System — Material 3 Expressive + `stacklyra.com` Palette

Use this specification to apply the exact **StackLyra** visual design, typography, Material 3 Expressive shapes/motion, and Light/Dark color system (shared across `stacklyra.com`, `erp.stacklyra.com`, and `edu.stacklyra.com`).

---

## 1. Brand Color Palette (`stacklyra.com`)

| Brand Role | Name | Hex | Usage |
|---|---|---|---|
| **Primary Accent** | Flame Orange | `#FF5B1F` | Primary CTAs, Extended FAB, active filter pills, focus rings, active nav icons |
| **Primary Hover** | Deep Ember | `#E6480F` | Primary button hover/pressed state (`#FF7340` in Dark Mode) |
| **Primary Soft** | Warm Apricot | `#FFE5D6` | Tonal buttons, icon badges, primary chips (Light Mode) |
| **Brand Ink / Anchor** | Deep Navy | `#0E1B3D` | Light Mode primary text, Light & Dark active sidebar pills, Logo squircle |
| **Light Canvas** | Warm Ivory | `#FAF8F3` | Main Light Mode page background |
| **Light Panel / Sidebar** | Warm Sand | `#F1EDE3` | Sidebar drawer, tonal cards, search bars, table headers |
| **Light Hairline** | Warm Linen | `#E6E1D4` | Borders, dividers, input resting borders |
| **Muted Text** | Slate Navy | `#5B6479` | Secondary labels & subtitles (`#A8B0C2` in Dark Mode) |
| **Success** | Fresh Mint | `#19C39A` | Paid / Synced / Active states (`#DFF8F1` soft bg in Light, `#082921` in Dark) |
| **Warning** | Warm Sun | `#FFC83D` | Pending / Grace / Warning states (`#FFF0BE` soft bg in Light, `#2E2204` in Dark) |
| **Tertiary** | Soft Lilac | `#B9A6FF` | Neutral KPI icon tiles, secondary highlights (`#6C53D8` Light / `#9E8BFF` Dark) |
| **Dark Canvas** | True Black | `#050608` | Main Dark Mode page background (OLED black — avoid lighter blues) |
| **Dark Sidebar / Card** | Charcoal Black | `#090B10` / `#0C0E14` | Dark Mode sidebar (`#090B10`) and elevated cards (`#0C0E14`) |

---

## 2. Typography (`next/font/google`)

Load the exact 3 font families used by `stacklyra.com`:
- **Display / Headings & KPI Numbers:** `Bricolage Grotesque` — weights `500, 600, 700, 800`, variable `--font-display`, tight tracking (`-0.02em` to `-0.03em`)
- **Body / UI:** `Inter` — weights `400, 500, 600, 700`, variable `--font-sans`
- **Monospace / Tables / Codes / Currency:** `JetBrains Mono` — weights `500, 700`, variable `--font-mono` with `font-variant-numeric: tabular-nums`

---

## 3. Drop-In CSS Tokens (`globals.css` — Tailwind CSS v4)

```css
@import "tailwindcss";

:root {
  color-scheme: light;

  /* Brand Anchors */
  --brand-ivory: #FAF8F3;
  --brand-sand: #F1EDE3;
  --brand-navy: #0E1B3D;
  --brand-navy-2: #16275A;
  --brand-orange: #FF5B1F;
  --brand-orange-d: #E6480F;
  --brand-orange-soft: #FFF0E8;
  --brand-mint: #19C39A;
  --brand-mint-soft: #E3F8F2;
  --brand-sun: #FFC83D;
  --brand-lilac: #B9A6FF;

  /* Light Mode Material 3 Expressive Roles */
  --md-primary: #FF5B1F;
  --md-on-primary: #FFFFFF;
  --md-primary-container: #FFE5D6;
  --md-on-primary-container: #4E1400;
  --md-primary-strong: #E6480F;

  --md-secondary: #0E1B3D;
  --md-on-secondary: #FAF8F3;
  --md-secondary-container: #E5E9F5;
  --md-on-secondary-container: #0E1B3D;

  --md-tertiary: #6C53D8;
  --md-tertiary-container: #EFEAFF;
  --md-on-tertiary-container: #24135E;

  --md-error: #C82333;
  --md-error-container: #FFE0E3;
  --md-on-error-container: #4B000B;

  --md-success: #19C39A;
  --md-success-container: #DFF8F1;
  --md-on-success-container: #064E3B;

  --md-warning: #E5A400;
  --md-warning-container: #FFF0BE;
  --md-on-warning-container: #4D3300;

  --md-surface: #FAF8F3;
  --md-on-surface: #0E1B3D;
  --md-surface-container-lowest: #FFFFFF;
  --md-surface-container-low: #F1EDE3;
  --md-surface-container-high: #E8E2D4;
  --md-surface-variant: #E6E1D4;
  --md-on-surface-variant: #5B6479;
  --md-outline: #868FA3;
  --md-outline-variant: #E6E1D4;
  --md-divider: #E6E1D4;

  /* High-Contrast Active Sidebar Nav Pill (Deep Navy on Warm Sand + Flame Orange icon) */
  --md-nav-active-bg: #0E1B3D;
  --md-nav-active-text: #FAF8F3;
  --md-nav-active-icon: #FF5B1F;
  --md-nav-active-ring: rgba(14, 27, 61, 0.14);
  --md-nav-active-shadow: 0 6px 16px -4px rgba(14, 27, 61, 0.30);

  /* M3 Expressive Spring Curves */
  --md-spring-spatial: cubic-bezier(0.34, 1.56, 0.64, 1);
  --md-spring-expressive: cubic-bezier(0.22, 1, 0.36, 1);
  --md-spring-effects: cubic-bezier(0.2, 0, 0, 1);

  /* Warm Navy-Tinted Elevation */
  --md-card-shadow: 0 0 0 1px rgba(14, 27, 61, 0.05), 0 2px 4px rgba(14, 27, 61, 0.04), 0 6px 18px -4px rgba(14, 27, 61, 0.06);
  --md-card-shadow-hover: 0 0 0 1px rgba(255, 91, 31, 0.16), 0 4px 10px rgba(14, 27, 61, 0.06), 0 18px 34px -8px rgba(14, 27, 61, 0.14);
  --md-tonal-shadow: 0 0 0 1px rgba(14, 27, 61, 0.04), 0 1px 3px rgba(14, 27, 61, 0.04);
  --md-elevation-1: 0 1px 2px rgba(14, 27, 61, 0.06), 0 2px 6px rgba(14, 27, 61, 0.04);
  --md-elevation-2: 0 2px 6px rgba(14, 27, 61, 0.08), 0 8px 20px -2px rgba(14, 27, 61, 0.08);
  --md-elevation-3: 0 6px 14px rgba(14, 27, 61, 0.10), 0 22px 48px -8px rgba(14, 27, 61, 0.22);
  --md-scrim: rgba(14, 27, 61, 0.46);
}

[data-theme="dark"] {
  color-scheme: dark;

  /* True Black Background + Pure White + Flame Orange + Darker StackLyra Navy (No light blue) */
  --md-primary: #FF5B1F;
  --md-on-primary: #FFFFFF;
  --md-primary-container: #2A1208;
  --md-on-primary-container: #FF8C61;
  --md-primary-strong: #FF7340;

  --md-secondary: #0E1B3D;
  --md-on-secondary: #FFFFFF;
  --md-secondary-container: #0E1B3D;
  --md-on-secondary-container: #FFFFFF;

  --md-tertiary: #9E8BFF;
  --md-tertiary-container: #1B1536;
  --md-on-tertiary-container: #E7E0FF;

  --md-error: #FF5A67;
  --md-error-container: #330B10;
  --md-on-error-container: #FFD4D8;

  --md-success: #19C39A;
  --md-success-container: #082921;
  --md-on-success-container: #6EE7C8;

  --md-warning: #FFC83D;
  --md-warning-container: #2E2204;
  --md-on-warning-container: #FFE082;

  --md-surface: #050608;
  --md-on-surface: #FFFFFF;
  --md-surface-container-lowest: #0C0E14;
  --md-surface-container-low: #090B10;
  --md-surface-container-high: #121622;
  --md-surface-variant: #161B29;
  --md-on-surface-variant: #A8B0C2;
  --md-outline: #384054;
  --md-outline-variant: #1B2133;
  --md-divider: #161B29;

  /* High-Contrast Active Sidebar Nav Pill (Darker Navy + Orange Accent Ring on Black) */
  --md-nav-active-bg: #0E1B3D;
  --md-nav-active-text: #FFFFFF;
  --md-nav-active-icon: #FF5B1F;
  --md-nav-active-ring: rgba(255, 91, 31, 0.50);
  --md-nav-active-shadow: 0 6px 20px -4px rgba(255, 91, 31, 0.22), inset 0 0 0 1px rgba(255, 91, 31, 0.45);

  --md-card-shadow: 0 4px 18px rgba(0, 0, 0, 0.65), inset 0 0 0 1px rgba(255, 255, 255, 0.07);
  --md-card-shadow-hover: 0 14px 32px rgba(0, 0, 0, 0.8), inset 0 0 0 1px rgba(255, 91, 31, 0.35);
  --md-tonal-shadow: 0 2px 8px rgba(0, 0, 0, 0.5), inset 0 0 0 1px rgba(255, 255, 255, 0.05);
  --md-elevation-1: 0 2px 6px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(255, 255, 255, 0.06);
  --md-elevation-2: 0 4px 14px rgba(0, 0, 0, 0.7), 0 8px 24px rgba(0, 0, 0, 0.5), inset 0 0 0 1px rgba(255, 255, 255, 0.07);
  --md-elevation-3: 0 12px 28px rgba(0, 0, 0, 0.78), 0 28px 60px -8px rgba(0, 0, 0, 0.85), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
  --md-scrim: rgba(0, 0, 0, 0.78);
}

@theme {
  --color-md-primary: var(--md-primary);
  --color-md-on-primary: var(--md-on-primary);
  --color-md-primary-container: var(--md-primary-container);
  --color-md-on-primary-container: var(--md-on-primary-container);
  --color-md-primary-strong: var(--md-primary-strong);
  --color-md-secondary: var(--md-secondary);
  --color-md-on-secondary: var(--md-on-secondary);
  --color-md-secondary-container: var(--md-secondary-container);
  --color-md-on-secondary-container: var(--md-on-secondary-container);
  --color-md-tertiary: var(--md-tertiary);
  --color-md-tertiary-container: var(--md-tertiary-container);
  --color-md-on-tertiary-container: var(--md-on-tertiary-container);
  --color-md-error: var(--md-error);
  --color-md-error-container: var(--md-error-container);
  --color-md-on-error-container: var(--md-on-error-container);
  --color-md-success: var(--md-success);
  --color-md-success-container: var(--md-success-container);
  --color-md-on-success-container: var(--md-on-success-container);
  --color-md-warning: var(--md-warning);
  --color-md-warning-container: var(--md-warning-container);
  --color-md-on-warning-container: var(--md-on-warning-container);
  --color-md-surface: var(--md-surface);
  --color-md-on-surface: var(--md-on-surface);
  --color-md-surface-container-lowest: var(--md-surface-container-lowest);
  --color-md-surface-container-low: var(--md-surface-container-low);
  --color-md-surface-container-high: var(--md-surface-container-high);
  --color-md-surface-variant: var(--md-surface-variant);
  --color-md-on-surface-variant: var(--md-on-surface-variant);
  --color-md-outline: var(--md-outline);
  --color-md-outline-variant: var(--md-outline-variant);
  --color-md-divider: var(--md-divider);
  --color-md-nav-active-bg: var(--md-nav-active-bg);
  --color-md-nav-active-text: var(--md-nav-active-text);
  --color-md-nav-active-icon: var(--md-nav-active-icon);

  --font-display: var(--font-display), "Bricolage Grotesque", system-ui, sans-serif;
  --font-sans: var(--font-sans), "Inter", system-ui, -apple-system, sans-serif;
  --font-mono: var(--font-mono), "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
}
```

---

## 4. Material 3 Expressive Shapes, Motion & Component Rules

| Component | Material 3 Expressive Pattern |
|---|---|
| **Buttons (`filled`, `tonal`, `outlined`, `text`, `icon`)** | Full pill at rest (`rounded-full`) that **morphs to a tactile squircle on press** (`active:rounded-[14px]`, `active:scale-[0.97]`) using `--md-spring-spatial`. Filled CTA uses Flame Orange (`bg-md-primary text-md-on-primary`) with warm orange glow shadow. |
| **Extended FAB (`+ Create`)** | Bold squircle (`h-14 rounded-[20px] active:rounded-[14px]`), Flame Orange (`bg-md-primary text-md-on-primary`), `font-display font-bold`, prominent lift on hover. |
| **Sidebar Navigation (`NavItem`)** | Sidebar background uses `bg-md-surface-container-low` (Warm Sand `#F1EDE3` in Light / Near-Black `#090B10` in Dark). **Active item** uses `bg-md-nav-active-bg text-md-nav-active-text shadow-(--md-nav-active-shadow)` (Deep Navy `#0E1B3D` pill + Ivory/White text + Flame Orange `#FF5B1F` icon) so it stands out sharply in both Light and Dark mode. |
| **Filter Chips** | **Shape-morphing selection:** Unselected = `rounded-xl bg-md-surface-container-low`; Selected = `rounded-full bg-md-primary text-md-on-primary` with checkmark icon. |
| **Segmented Buttons** | Full pill track (`rounded-full bg-md-surface-container-low p-1`); selected option uses high-contrast `bg-md-on-surface text-md-surface` pill with a Flame Orange checkmark. |
| **Status Chips** | Soft pill badges (`rounded-full px-3 py-1 text-xs font-semibold`) mapped to Mint (`success`), Apricot (`primary`), Sun (`warning`), Navy-tint (`neutral`), Crimson (`error`). |
| **Cards & KPI StatCards** | Generous `rounded-[26px]` borderless tonal surfaces (`bg-md-surface-container-lowest` + `--md-card-shadow`). StatCard KPI numbers use `font-display text-[32px] font-bold tabular-nums tracking-[-0.03em]` paired with `rounded-[16px]` tinted icon squircles. |
| **Dialogs & Auth / Splash Containers** | `rounded-[32px]` (or `rounded-t-[32px]` mobile bottom sheets) with `shadow-(--md-elevation-3)` and spring entrance animations (`md-anim-rise`, `md-anim-dialog`). Auth & Splash screens use the subtle ambient radial backdrop `.m3-expressive-canvas` (warm orange + mint + lilac radial tints over `--md-surface`). |
| **Inputs & Selects** | `rounded-[14px]` resting on `border-md-outline-variant`, transitioning to `border-md-primary ring-3 ring-md-primary/15` on focus with floating notched label. |
| **Progress Bars** | `h-2 rounded-full` thick pill tracks shifting color by threshold: Error `<15%`, Sun Warning `<40%`, Flame Orange `40–79%`, Fresh Mint `≥80%`. |
| **Brand Mark (`StackLyraLogo`)** | Geometric origami bird mark (`#FFC83D` Sun, `#FF5B1F` / `#E6480F` Orange, `#FAF8F3` Ivory head, `#19C39A` Mint eye spark) enclosed inside a `#0E1B3D` Deep Navy `rx="16"` Material 3 squircle (`64×64` viewBox). |
