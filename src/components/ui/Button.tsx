"use client";

import React from "react";

export interface M3ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "filled" | "tonal" | "outlined" | "text" | "icon";
  size?: "sm" | "md" | "lg";
  icon?: React.ReactNode;
}

/**
 * Material 3 Expressive Button
 * Tight, unclipped elevation shadows + `shrink-0 whitespace-nowrap` so buttons never
 * get squished or clip shadows inside cards, headers, or scroll rows.
 */
export function Button({
  variant = "filled",
  size = "md",
  icon,
  children,
  className = "",
  ...props
}: M3ButtonProps) {
  // Use finite pill radii (20px–24px) rather than Tailwind v4 `rounded-full` (`calc(infinity * 1px)`)
  // so `active:rounded-*` morphs smoothly without snapping to square corners on release.
  const sizeStyles =
    variant === "icon"
      ? "w-10 h-10 sm:w-11 sm:h-11 rounded-[22px] active:rounded-[14px] p-0"
      : size === "sm"
      ? "h-9 px-3.5 sm:px-4 text-xs gap-1.5 rounded-[18px] active:rounded-[12px]"
      : size === "lg"
      ? "h-11 sm:h-12 px-5 sm:px-6 text-sm gap-2 rounded-[24px] active:rounded-[16px]"
      : "h-10 px-4 sm:px-5 text-sm gap-2 rounded-[20px] active:rounded-[14px]";

  const variantStyles = {
    filled:
      "border-0 bg-md-primary text-md-on-primary font-semibold tracking-[0.005em] shadow-[0_1px_2px_rgba(255,91,31,0.25)] hover:bg-md-primary-strong hover:shadow-[0_3px_8px_-1px_rgba(255,91,31,0.34)] active:scale-[0.975] disabled:opacity-40 disabled:pointer-events-none",
    tonal:
      "border-0 bg-md-primary-container text-md-on-primary-container font-semibold tracking-[0.005em] hover:bg-md-primary hover:text-md-on-primary hover:shadow-[0_2px_6px_-1px_rgba(255,91,31,0.28)] active:scale-[0.975] disabled:opacity-40 disabled:pointer-events-none",
    outlined:
      "border border-md-outline-variant bg-md-surface-container-lowest text-md-on-surface font-semibold tracking-[0.005em] hover:bg-md-secondary-container hover:border-transparent hover:text-md-on-secondary-container active:scale-[0.975] disabled:opacity-40 disabled:pointer-events-none",
    text: "border-0 bg-transparent text-md-primary font-semibold tracking-[0.005em] hover:bg-md-primary-container/60 active:scale-[0.975] disabled:opacity-40 disabled:pointer-events-none",
    icon: "border-0 bg-transparent text-md-on-surface-variant hover:bg-md-surface-container-high hover:text-md-on-surface active:scale-[0.93]",
  }[variant];

  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center shrink-0 whitespace-nowrap select-none ${sizeStyles} ${variantStyles} ${className}`}
      {...props}
    >
      {icon && <span className="shrink-0 flex items-center">{icon}</span>}
      {children}
    </button>
  );
}

/**
 * Material 3 Expressive Extended FAB (Primary Action Anchor in Navigation Drawer)
 * Crisp, contained elevation shadow so it never clips inside the sidebar drawer.
 */
export function ExtendedFab({
  icon,
  label,
  onClick,
  collapsed = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick?: () => void;
  collapsed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`border-0 h-13 sm:h-14 rounded-[18px] active:rounded-[14px] bg-md-primary text-md-on-primary font-display font-bold text-sm tracking-[-0.01em] shadow-[0_2px_6px_-1px_rgba(255,91,31,0.32)] hover:bg-md-primary-strong hover:shadow-[0_4px_10px_-2px_rgba(255,91,31,0.38)] active:scale-[0.975] inline-flex items-center shrink-0 whitespace-nowrap ${
        collapsed ? "w-13 h-13 justify-center p-0" : "px-5 gap-3 w-full"
      }`}
    >
      <span className="shrink-0 flex items-center">{icon}</span>
      {!collapsed && <span>{label}</span>}
    </button>
  );
}
