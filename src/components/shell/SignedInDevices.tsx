"use client";

import React, { useCallback, useEffect, useState } from "react";
import { LogOut, Monitor, Smartphone } from "lucide-react";
import { Button, Card, StatusChip } from "@/components/ui/m3";

interface DeviceSession {
  id: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ip: string;
  userAgent: string;
}

const fmt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Short, readable device name from a user-agent string ("Chrome on Windows"). */
function describeDevice(ua: string): { label: string; mobile: boolean } {
  const s = ua || "";
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /OPR\//.test(s)
    ? "Opera"
    : /Chrome\//.test(s)
    ? "Chrome"
    : /Firefox\//.test(s)
    ? "Firefox"
    : /Safari\//.test(s)
    ? "Safari"
    : "Browser";
  const os = /Android/.test(s)
    ? "Android"
    : /iPhone|iPad|iPod/.test(s)
    ? "iPhone / iPad"
    : /Windows/.test(s)
    ? "Windows"
    : /Mac OS X/.test(s)
    ? "Mac"
    : /Linux/.test(s)
    ? "Linux"
    : "unknown device";
  return { label: s ? `${browser} on ${os}` : "Unknown device", mobile: /Android|iPhone|iPad|Mobile/.test(s) };
}

/** Settings → Session: every device this account is signed in on, with sign-out controls. */
export function SignedInDevices({
  onSignOutHere,
  onNotify,
}: {
  onSignOutHere: () => void;
  onNotify: (message: string) => void;
}) {
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/auth?view=sessions", { signal: AbortSignal.timeout(20_000) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load your devices.");
      setSessions(data.sessions || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your devices.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function signOutOthers() {
    setBusy(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "LOGOUT_OTHERS" }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not sign out other devices.");
      setSessions(data.sessions || []);
      onNotify(
        data.revoked
          ? `Signed out ${data.revoked} other device${data.revoked === 1 ? "" : "s"}.`
          : "No other devices were signed in."
      );
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Could not sign out other devices.");
    } finally {
      setBusy(false);
    }
  }

  const others = (sessions || []).filter((s) => !s.current).length;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-md-on-surface">Where you're signed in</h2>
          <p className="text-xs text-md-on-surface-variant mt-0.5">
            Sign out a device you don't recognise, or every other device after changing your password. It takes effect
            within a few seconds.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="tonal"
            icon={<LogOut className="w-4 h-4" />}
            disabled={busy || others === 0}
            onClick={() => void signOutOthers()}
          >
            {busy ? "Signing out…" : "Sign out other devices"}
          </Button>
          <Button variant="outlined" onClick={onSignOutHere}>
            Sign out here
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-2xl px-4 py-3 text-sm bg-md-error-container text-md-on-error-container">
          {error}
        </div>
      )}

      {!sessions && !error ? (
        <div className="text-sm text-md-on-surface-variant">Loading…</div>
      ) : (
        <ul className="divide-y divide-md-divider rounded-2xl bg-md-surface-container-low overflow-hidden">
          {(sessions || []).map((s) => {
            const device = describeDevice(s.userAgent);
            return (
              <li key={s.id} className="flex items-start gap-3 px-4 py-3">
                <div className="w-9 h-9 rounded-full bg-md-surface-container-lowest flex items-center justify-center shrink-0 text-md-on-surface-variant">
                  {device.mobile ? <Smartphone className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-md-on-surface">{device.label}</span>
                    {s.current && <StatusChip label="This device" variant="success" />}
                  </div>
                  <div className="text-xs text-md-on-surface-variant">
                    {s.ip} · signed in {fmt(s.createdAt)} · active {fmt(s.lastSeenAt)} · ends {fmt(s.expiresAt)}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
