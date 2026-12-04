"use client";

import React, { useRef } from "react";
import { Product } from "@/lib/types";
import { kitchenStationLabel } from "@/lib/kitchen-stations";
import {
  Camera,
  Coffee,
  Croissant,
  Flame,
  Gift,
  Soup,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";

interface DishVisualProps {
  product: Product;
  canEditImage?: boolean;
  onImageUpload?: (productId: string, base64OrUrl: string) => void;
}

export default function DishVisual({
  product,
  canEditImage = false,
  onImageUpload,
}: DishVisualProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const getStationMeta = () => {
    const label = kitchenStationLabel(product.kitchenStation);
    switch (product.kitchenStation) {
      case "BBQ_GRILL":
        return { label, Icon: Flame };
      case "RICE_PULAO":
        return { label, Icon: UtensilsCrossed };
      case "TANDOOR":
        return { label, Icon: Croissant };
      case "SWEET_RETAIL":
        return { label, Icon: Gift };
      case "BEVERAGES":
        return { label, Icon: Coffee };
      default:
        return { label, Icon: Soup };
    }
  };

  const station = getStationMeta();
  const StationIcon = station.Icon;

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !onImageUpload) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onImageUpload(product.id, reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="relative h-24 w-full rounded-xl bg-md-surface-container-low group-hover:bg-md-secondary-container/45 overflow-hidden flex flex-col justify-between transition-all duration-200 ease-out">
      {canEditImage && onImageUpload && (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />
      )}

      {product.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- user/bulk-imported product photo
        <img
          src={product.imageUrl}
          alt={product.name}
          className="absolute inset-0 w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-200 ease-out"
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-2 text-center select-none">
          <div className="w-8 h-8 rounded-xl bg-md-primary-container text-md-on-primary-container group-hover:scale-105 flex items-center justify-center transition-transform duration-200 ease-out">
            <StationIcon className="w-4 h-4" strokeWidth={1.8} />
          </div>
          <span className="text-[10px] text-md-on-surface-variant mt-1 truncate max-w-full px-1">
            {station.label}
          </span>
        </div>
      )}

      {/* Top Overlay Badges */}
      <div className="relative z-10 flex items-center justify-between p-1.5">
        <div className="flex items-center gap-1">
          <span className="font-mono text-[10px] font-medium text-md-on-surface bg-md-surface-container-lowest/90 px-1.5 py-0.5 rounded-md shadow-2xs">
            #{product.code}
          </span>
          {product.popular && (
            <span
              title="Popular item"
              className="inline-flex items-center justify-center p-1 rounded-md bg-md-primary-container/95 text-md-on-primary-container shadow-2xs"
            >
              <Sparkles className="w-2.5 h-2.5" strokeWidth={2} />
            </span>
          )}
        </div>

        {canEditImage && onImageUpload && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              fileInputRef.current?.click();
            }}
            title={product.imageUrl ? "Change item photo" : "Upload item photo"}
            className={`border-0 flex items-center justify-center p-1 rounded-md bg-md-surface-container-lowest/90 hover:bg-md-primary text-md-on-surface hover:text-md-on-primary shadow-2xs transition-all duration-150 ${
              product.imageUrl ? "opacity-0 group-hover:opacity-100 focus:opacity-100" : ""
            }`}
          >
            <Camera className="w-3 h-3" strokeWidth={1.8} />
          </button>
        )}
      </div>

      {/* Bottom Overlay Badges (only show retail stock or non-default tax badge to keep photo clean) */}
      <div className="relative z-10 flex items-center justify-between p-1.5">
        {product.segment === "RETAIL" ? (
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-md-secondary-container/95 text-md-on-secondary-container">
            {product.stockQty} {product.unit}
          </span>
        ) : (
          <span />
        )}
        {product.taxMode !== "EXCLUSIVE" && (
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-md-surface-container-lowest/90 text-md-on-surface-variant shadow-2xs">
            {product.taxMode === "INCLUSIVE" ? "Incl." : "Exempt"}
          </span>
        )}
      </div>
    </div>
  );
}
