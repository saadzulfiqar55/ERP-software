"use client";

import React from "react";
import { Check } from "lucide-react";

/**
 * Reusable Material Design 3 Switch (52x32px track, growing thumb with check icon)
 */
export function Switch({
  checked,
  onChange,
  label,
  helperText,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  helperText?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      {(label || helperText) && (
        <div>
          {label && (
            <div className="text-sm font-medium text-md-on-surface">{label}</div>
          )}
          {helperText && (
            <div className="text-xs text-md-on-surface-variant mt-0.5">
              {helperText}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label || "Toggle switch"}
        onClick={() => onChange(!checked)}
        className={`relative w-[52px] h-[32px] rounded-[16px] p-1 flex items-center border transition-[background-color,border-color,box-shadow] duration-200 shrink-0 ${
          checked
            ? "bg-md-primary border-transparent shadow-[inset_0_1px_2px_rgba(0,0,0,0.15)]"
            : "bg-md-surface-container-high border-md-outline-variant hover:border-md-outline"
        }`}
      >
        <span
          className={`w-6 h-6 rounded-full flex items-center justify-center transition-[transform,background-color] duration-200 ${
            checked
              ? "translate-x-[18px] scale-100 bg-md-on-primary text-md-primary shadow-xs"
              : "translate-x-0 scale-[0.72] bg-md-on-surface-variant/80"
          }`}
        >
          {checked && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
        </span>
      </button>
    </div>
  );
}

/**
 * Reusable Material Design 3 Checkbox
 */
export function Checkbox({
  checked,
  onChange,
  ariaLabel = "Select row",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={`w-[18px] h-[18px] rounded-[4px] border flex items-center justify-center transition-colors duration-150 ${
        checked
          ? "bg-md-primary border-md-primary text-md-on-primary shadow-2xs"
          : "border-md-outline-variant bg-md-surface-container-lowest hover:border-md-primary"
      }`}
    >
      {checked && <Check className="w-3.5 h-3.5" strokeWidth={2.5} />}
    </button>
  );
}
