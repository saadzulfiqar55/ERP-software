"use client";

import React, { useEffect, useState } from "react";
import { Palette, RotateCcw } from "lucide-react";
import { Button, Card, StatusChip, useThemePreference } from "@/components/ui/m3";
import {
  applyTenantThemeColors,
  BRAND_COLOR_PRESETS,
  DEFAULT_TENANT_THEME_COLORS,
  isValidHexColor,
} from "@/lib/theme-colors";
import type { TenantOrganization, TenantThemeColors } from "@/lib/types";

interface TenantThemeColorsCardProps {
  tenant: TenantOrganization | null;
  canEdit: boolean;
  onTenantUpdated: (next: TenantOrganization) => void;
  onNotify: (msg: string) => void;
}

const COLOR_ROLES = [
  {
    key: "primary" as const,
    label: "Main (Primary)",
    helper: "Checkout buttons, selected filters, active highlights & badges",
  },
  {
    key: "secondary" as const,
    label: "Secondary",
    helper: "Active sidebar pill, order-type toggles & structural accents",
  },
  {
    key: "tertiary" as const,
    label: "Tertiary",
    helper: "Accent chips, secondary highlights & neutral status tiles",
  },
];

export function TenantThemeColorsCard({
  tenant,
  canEdit,
  onTenantUpdated,
  onNotify,
}: TenantThemeColorsCardProps) {
  const { resolvedTheme } = useThemePreference();
  const saved = tenant?.branding?.themeColors;

  const [draft, setDraft] = useState<Required<TenantThemeColors>>({
    primary: saved?.primary || DEFAULT_TENANT_THEME_COLORS.primary,
    secondary: saved?.secondary || DEFAULT_TENANT_THEME_COLORS.secondary,
    tertiary: saved?.tertiary || DEFAULT_TENANT_THEME_COLORS.tertiary,
  });
  const [hexInputs, setHexInputs] = useState<Required<TenantThemeColors>>({
    primary: saved?.primary || DEFAULT_TENANT_THEME_COLORS.primary,
    secondary: saved?.secondary || DEFAULT_TENANT_THEME_COLORS.secondary,
    tertiary: saved?.tertiary || DEFAULT_TENANT_THEME_COLORS.tertiary,
  });
  const [saving, setSaving] = useState(false);

  // Keep draft synced when tenant changes (e.g. after save or workspace reload)
  useEffect(() => {
    const next: Required<TenantThemeColors> = {
      primary: saved?.primary || DEFAULT_TENANT_THEME_COLORS.primary,
      secondary: saved?.secondary || DEFAULT_TENANT_THEME_COLORS.secondary,
      tertiary: saved?.tertiary || DEFAULT_TENANT_THEME_COLORS.tertiary,
    };
    setDraft(next);
    setHexInputs(next);
  }, [saved?.primary, saved?.secondary, saved?.tertiary]);

  const isDefault =
    draft.primary.toUpperCase() === DEFAULT_TENANT_THEME_COLORS.primary &&
    draft.secondary.toUpperCase() === DEFAULT_TENANT_THEME_COLORS.secondary &&
    draft.tertiary.toUpperCase() === DEFAULT_TENANT_THEME_COLORS.tertiary;

  const savedNormalized: Required<TenantThemeColors> = {
    primary: (saved?.primary || DEFAULT_TENANT_THEME_COLORS.primary).toUpperCase(),
    secondary: (saved?.secondary || DEFAULT_TENANT_THEME_COLORS.secondary).toUpperCase(),
    tertiary: (saved?.tertiary || DEFAULT_TENANT_THEME_COLORS.tertiary).toUpperCase(),
  };

  const isDirty =
    draft.primary.toUpperCase() !== savedNormalized.primary ||
    draft.secondary.toUpperCase() !== savedNormalized.secondary ||
    draft.tertiary.toUpperCase() !== savedNormalized.tertiary;

  // Live preview draft colors while editing; revert to saved colors on unmount if unsaved
  useEffect(() => {
    if (!canEdit) return;
    if (isDirty) {
      applyTenantThemeColors(isDefault ? undefined : draft, resolvedTheme);
    }
    return () => {
      if (isDirty) {
        applyTenantThemeColors(saved, resolvedTheme);
      }
    };
  }, [canEdit, isDirty, isDefault, draft, saved, resolvedTheme]);

  function setColorRole(key: keyof TenantThemeColors, value: string) {
    const normalized = value.toUpperCase();
    setHexInputs((prev) => ({ ...prev, [key]: normalized }));
    if (isValidHexColor(normalized)) {
      setDraft((prev) => ({ ...prev, [key]: normalized }));
    }
  }

  function applyPreset(colors: Required<TenantThemeColors>) {
    setDraft({ ...colors });
    setHexInputs({ ...colors });
  }

  async function saveColors(nextColors: TenantThemeColors | null) {
    setSaving(true);
    try {
      const res = await fetch("/api/state", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `brand-colors-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        },
        body: JSON.stringify({
          branding: { themeColors: nextColors },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotify(data.error || "Could not save workspace color scheme.");
        return;
      }
      if (data.tenant) {
        onTenantUpdated(data.tenant);
        applyTenantThemeColors(data.tenant.branding?.themeColors, resolvedTheme);
      }
      onNotify(
        nextColors === null
          ? "Reset workspace color scheme to StackLyra defaults."
          : "Workspace brand color scheme saved for all staff devices."
      );
    } catch {
      onNotify("Network error while saving color scheme.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSave() {
    if (
      !isValidHexColor(hexInputs.primary) ||
      !isValidHexColor(hexInputs.secondary) ||
      !isValidHexColor(hexInputs.tertiary)
    ) {
      onNotify("Enter valid 6-digit hex codes (e.g. #FF5B1F) for all three colors.");
      return;
    }
    await saveColors(isDefault ? null : draft);
  }

  function handleDiscardPreview() {
    setDraft(savedNormalized);
    setHexInputs(savedNormalized);
    applyTenantThemeColors(saved, resolvedTheme);
  }

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-[14px] bg-md-primary-container text-md-on-primary-container flex items-center justify-center shrink-0">
            <Palette className="w-5 h-5" strokeWidth={1.8} />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-md-on-surface">
              Workspace Brand Color Scheme
            </h2>
            <p className="text-xs text-md-on-surface-variant mt-0.5">
              Customize Main, Secondary, and Tertiary colors for{" "}
              <span className="font-medium text-md-on-surface">
                {tenant?.branding?.displayName || tenant?.name || "your workspace"}
              </span>
              . Contrast &amp; dark-mode shades adapt automatically across every device.
            </p>
          </div>
        </div>
        <StatusChip
          label={saved ? "Custom Brand Active" : "StackLyra Default"}
          variant={saved ? "primary" : "neutral"}
        />
      </div>

      {/* 3 Brand Color Pickers: Main / Secondary / Tertiary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {COLOR_ROLES.map((role) => {
          const valid = isValidHexColor(hexInputs[role.key]);
          return (
            <div
              key={role.key}
              className="p-3.5 rounded-2xl bg-md-surface-container-low border border-md-outline-variant/60 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-md-on-surface">
                  {role.label}
                </div>
                <span
                  className="w-5 h-5 rounded-full border border-md-outline-variant shrink-0"
                  style={{ backgroundColor: draft[role.key] }}
                />
              </div>
              <p className="text-[11px] text-md-on-surface-variant leading-snug">
                {role.helper}
              </p>
              <div className="flex items-center gap-2 pt-0.5">
                <label className="relative w-10 h-10 rounded-xl overflow-hidden border border-md-outline-variant shrink-0 bg-md-surface-container-lowest">
                  <input
                    type="color"
                    disabled={!canEdit || saving}
                    aria-label={`Pick ${role.label} color`}
                    value={draft[role.key]}
                    onChange={(e) => setColorRole(role.key, e.target.value)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                  />
                  <span
                    className="block w-full h-full"
                    style={{ backgroundColor: draft[role.key] }}
                  />
                </label>
                <input
                  type="text"
                  disabled={!canEdit || saving}
                  aria-label={`${role.label} hex color`}
                  value={hexInputs[role.key]}
                  maxLength={7}
                  onChange={(e) => setColorRole(role.key, e.target.value)}
                  className={`flex-1 min-w-0 h-10 px-3 rounded-xl bg-md-surface-container-lowest border font-mono text-xs uppercase text-md-on-surface outline-none focus-visible:outline-none ${
                    valid
                      ? "border-md-outline-variant focus:border-md-primary"
                      : "border-md-error text-md-error"
                  } disabled:opacity-60`}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Quick Presets */}
      {canEdit && (
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-md-on-surface-variant">
            Quick Brand Presets
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {BRAND_COLOR_PRESETS.map((preset) => {
              const isSelected =
                draft.primary.toUpperCase() === preset.colors.primary &&
                draft.secondary.toUpperCase() === preset.colors.secondary &&
                draft.tertiary.toUpperCase() === preset.colors.tertiary;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={saving}
                  onClick={() => applyPreset(preset.colors)}
                  className={`p-2.5 rounded-xl text-left border transition-colors ${
                    isSelected
                      ? "bg-md-primary-container/60 border-md-primary"
                      : "bg-md-surface-container-low border-md-outline-variant/60 hover:bg-md-surface-container-high"
                  }`}
                >
                  <div className="flex items-center gap-1 mb-1.5">
                    <span
                      className="w-4 h-4 rounded-full border border-black/15"
                      style={{ backgroundColor: preset.colors.primary }}
                    />
                    <span
                      className="w-4 h-4 rounded-full border border-black/15"
                      style={{ backgroundColor: preset.colors.secondary }}
                    />
                    <span
                      className="w-4 h-4 rounded-full border border-black/15"
                      style={{ backgroundColor: preset.colors.tertiary }}
                    />
                  </div>
                  <div className="text-xs font-semibold text-md-on-surface truncate">
                    {preset.name}
                  </div>
                  <div className="text-[10px] text-md-on-surface-variant truncate">
                    {preset.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Live Preview Strip */}
      <div className="p-3.5 rounded-2xl bg-md-surface-container-low border border-md-outline-variant/50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-md-primary text-md-on-primary">
            Main Action
          </span>
          <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-md-secondary text-md-on-secondary">
            Secondary Active
          </span>
          <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-md-tertiary-container text-md-on-tertiary-container">
            Tertiary Accent
          </span>
        </div>
        {isDirty && (
          <span className="text-[11px] font-medium text-md-primary">
            Live preview active — click Save to persist
          </span>
        )}
      </div>

      {/* Actions */}
      {canEdit ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="filled"
              disabled={saving || !isDirty}
              onClick={() => void handleSave()}
            >
              {saving ? "Saving…" : "Save color scheme"}
            </Button>
            {isDirty && (
              <Button
                type="button"
                variant="outlined"
                disabled={saving}
                onClick={handleDiscardPreview}
              >
                Discard preview
              </Button>
            )}
          </div>
          {(saved || !isDefault) && (
            <Button
              type="button"
              variant="text"
              size="sm"
              disabled={saving}
              icon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={() => void saveColors(null)}
            >
              Reset to StackLyra defaults
            </Button>
          )}
        </div>
      ) : (
        <p className="text-xs text-md-on-surface-variant">
          Only workspace Admins can change the organization&apos;s brand colors.
        </p>
      )}
    </Card>
  );
}
