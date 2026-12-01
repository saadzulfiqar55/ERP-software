import React from "react";
import { StackLyraLogo } from "./StackLyraLogo";

/**
 * The workspace's own logo when the owner has uploaded one, otherwise the StackLyra mark.
 * Same footprint either way, so layouts don't shift.
 */
export function BrandMark({
  logoUrl,
  name,
  size = 40,
  className = "",
}: {
  logoUrl?: string;
  name?: string;
  size?: number;
  className?: string;
}) {
  if (!logoUrl) return <StackLyraLogo size={size} className={className} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- data URL, nothing for next/image to optimise
    <img
      src={logoUrl}
      alt={name ? `${name} logo` : "Business logo"}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`object-contain rounded-[22%] bg-white ring-1 ring-md-outline-variant/40 ${className}`}
    />
  );
}

export default BrandMark;
