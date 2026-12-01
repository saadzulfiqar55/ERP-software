"use client";

import React from "react";
import { Plus, X } from "lucide-react";
import { Button, CompactField } from "@/components/ui/m3";

/** One size/portion row while editing. `id` is kept for existing sizes so past sales and purchase lines still match. */
export interface VariantDraft {
  id?: string;
  name: string;
  price: string;
  costPrice?: number;
}

const PRESETS: Array<{ label: string; names: string[] }> = [
  { label: "One price", names: ["Regular"] },
  { label: "Full / Half", names: ["Full", "Half"] },
  { label: "Plate / Half plate", names: ["Plate", "Half plate"] },
  { label: "1 KG / ½ KG", names: ["1 KG", "½ KG"] },
  { label: "S / M / L", names: ["Small", "Medium", "Large"] },
];

export const MAX_VARIANTS = 12;

/** Applies a preset: keeps prices already typed for sizes with the same name, in the same position otherwise. */
function applyPreset(current: VariantDraft[], names: string[]): VariantDraft[] {
  return names.map((name, i) => {
    const sameName = current.find((v) => v.name.trim().toLowerCase() === name.toLowerCase());
    const samePos = current[i];
    const keep = sameName || samePos;
    return { id: keep?.id, costPrice: keep?.costPrice, name, price: keep?.price || "" };
  });
}

/** Returns an error message, or null when the sizes are valid. */
export function validateVariants(rows: VariantDraft[]): string | null {
  if (rows.length === 0) return "Add at least one size with a price.";
  const seen = new Set<string>();
  for (const row of rows) {
    const name = row.name.trim();
    if (!name) return "Give every size a name (for example Full, Half or 1 KG).";
    const key = name.toLowerCase();
    if (seen.has(key)) return `"${name}" is listed twice. Each size needs its own name.`;
    seen.add(key);
    const price = Number(row.price);
    if (row.price.trim() === "" || !Number.isFinite(price) || price < 0) {
      return `Enter a price for "${name}".`;
    }
  }
  return null;
}

/**
 * Sizes / portions for a menu item (Full and Half, Plate and Half plate, 1 KG and ½ KG…).
 * Each size has its own price and shows as its own button on the POS.
 */
export function VariantsEditor({
  rows,
  onChange,
}: {
  rows: VariantDraft[];
  onChange: (rows: VariantDraft[]) => void;
}) {
  const update = (i: number, patch: Partial<VariantDraft>) =>
    onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  return (
    <div className="p-3.5 rounded-xl bg-md-surface-container-low space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-md-on-surface-variant">Sizes &amp; prices (PKR)</span>
        <span className="text-[11px] text-md-on-surface-variant">Each size is its own button on the POS</span>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick size presets">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => onChange(applyPreset(rows, p.names))}
            className="h-7 px-3 rounded-full border border-md-outline-variant/70 bg-md-surface-container-lowest text-[11px] font-medium text-md-on-surface-variant hover:border-md-primary hover:text-md-primary transition-colors"
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {rows.map((row, i) => (
          <div key={row.id || `new-${i}`} className="flex items-center gap-2">
            <CompactField
              value={row.name}
              onChange={(v) => update(i, { name: v })}
              placeholder={i === 0 ? "e.g. Full" : "e.g. Half"}
              className="flex-1 min-w-0"
            />
            <CompactField
              type="number"
              mono
              min={0}
              value={row.price}
              onChange={(v) => update(i, { price: v })}
              placeholder="Price"
              className="w-28 shrink-0"
            />
            <button
              type="button"
              aria-label={`Remove size ${row.name || i + 1}`}
              disabled={rows.length === 1}
              onClick={() => onChange(rows.filter((_, idx) => idx !== i))}
              className="w-8 h-8 shrink-0 rounded-full border-0 flex items-center justify-center text-md-on-surface-variant hover:bg-md-surface-container-high disabled:opacity-30 disabled:pointer-events-none"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>

      {rows.length < MAX_VARIANTS && (
        <Button
          type="button"
          variant="text"
          size="sm"
          icon={<Plus className="w-4 h-4" />}
          onClick={() => onChange([...rows, { name: "", price: "" }])}
        >
          Add a size
        </Button>
      )}
    </div>
  );
}

export default VariantsEditor;
