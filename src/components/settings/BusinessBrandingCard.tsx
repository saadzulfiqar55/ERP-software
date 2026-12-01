"use client";

import React, { useEffect, useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { Button, Card, OutlinedTextField } from "@/components/ui/m3";
import { BrandMark } from "@/components/ui/BrandMark";
import type { TenantOrganization } from "@/lib/types";

const MAX_SIDE = 256;
const MAX_DATA_URL = 140_000;

/** Reads an image file and returns a square-bounded (≤256 px) WebP/PNG data URL. */
async function resizeLogo(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) {
    throw new Error("Choose a PNG, JPG or WebP image.");
  }
  if (file.size > 8 * 1024 * 1024) throw new Error("That image is over 8 MB. Choose a smaller one.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("That file could not be read as an image."));
      el.src = url;
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser could not process the image.");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    for (const quality of [0.92, 0.8, 0.65]) {
      const out = canvas.toDataURL("image/webp", quality); // PNG if WebP isn't supported
      if (out.length <= MAX_DATA_URL) return out;
    }
    throw new Error("That logo is too detailed to store. Try a simpler or smaller image.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Owner settings: the business's own logo and name, shown in the app header and on receipts
 * in place of StackLyra's.
 */
export function BusinessBrandingCard({
  tenant,
  onSaved,
  notify,
}: {
  tenant: TenantOrganization | null;
  onSaved: (tenant: TenantOrganization) => void;
  notify: (message: string) => void;
}) {
  const [name, setName] = useState(tenant?.branding?.displayName || "");
  const [logo, setLogo] = useState(tenant?.branding?.logoDataUrl || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setName(tenant?.branding?.displayName || "");
    setLogo(tenant?.branding?.logoDataUrl || "");
  }, [tenant?.branding?.displayName, tenant?.branding?.logoDataUrl]);

  const savedName = tenant?.branding?.displayName || "";
  const savedLogo = tenant?.branding?.logoDataUrl || "";
  const dirty = name.trim() !== savedName || logo !== savedLogo;

  async function pickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    try {
      setLogo(await resizeLogo(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "That image could not be used.");
    }
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branding: { displayName: name.trim(), logoDataUrl: logo || null } }),
        signal: AbortSignal.timeout(30_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Could not save (error ${res.status}).`);
        return;
      }
      if (data.tenant) onSaved(data.tenant as TenantOrganization);
      notify("Business name and logo saved.");
    } catch {
      setError("No connection. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const shownName = name.trim() || tenant?.name || "Your business";

  return (
    <Card className="space-y-5">
      <div>
        <h2 className="font-display text-lg font-bold text-md-on-surface">Business name &amp; logo</h2>
        <p className="text-xs text-md-on-surface-variant mt-0.5">
          Shown to your staff at the top of the app and printed on customer receipts.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[auto_1fr] gap-6 items-start">
        <div className="flex flex-col items-center gap-3">
          <div className="w-28 h-28 rounded-[28px] bg-md-surface-container-low border border-md-outline-variant/60 flex items-center justify-center">
            <BrandMark logoUrl={logo || undefined} name={shownName} size={88} />
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={pickFile}
          />
          <div className="flex flex-wrap justify-center gap-1.5">
            <Button
              variant="tonal"
              size="sm"
              icon={<ImagePlus className="w-4 h-4" strokeWidth={1.8} />}
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              {logo ? "Change logo" : "Upload logo"}
            </Button>
            {logo && (
              <Button
                variant="text"
                size="sm"
                icon={<Trash2 className="w-4 h-4" strokeWidth={1.8} />}
                onClick={() => setLogo("")}
                disabled={busy}
              >
                Remove
              </Button>
            )}
          </div>
          <p className="text-[11px] text-md-on-surface-variant text-center max-w-[180px]">
            Square PNG or JPG works best. It&apos;s resized automatically.
          </p>
        </div>

        <div className="space-y-4">
          <OutlinedTextField
            label="Business name"
            value={name}
            onChange={setName}
            placeholder={tenant?.name || "e.g. Bilal Traders"}
            helperText={`Leave empty to use your workspace name (${tenant?.name || "set by StackLyra"}).`}
          />

          <div className="rounded-2xl bg-md-surface-container-low p-4 space-y-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-md-on-surface-variant">Preview</div>
            <div className="flex items-center gap-3">
              <BrandMark logoUrl={logo || undefined} name={shownName} size={40} />
              <div className="min-w-0">
                <div className="font-medium text-base text-md-on-surface truncate leading-tight">{shownName}</div>
                <div className="text-xs text-md-on-surface-variant">Powered by StackLyra</div>
              </div>
            </div>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-xl bg-md-error-container text-md-on-error-container text-xs font-medium">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            {dirty && (
              <Button
                variant="text"
                onClick={() => {
                  setName(savedName);
                  setLogo(savedLogo);
                  setError("");
                }}
                disabled={busy}
              >
                Undo changes
              </Button>
            )}
            <Button onClick={save} disabled={busy || !dirty}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

export default BusinessBrandingCard;
