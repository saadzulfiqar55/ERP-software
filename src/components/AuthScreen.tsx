"use client";

import React, { useEffect, useState } from "react";
import {
  ActiveSession,
  SessionAuditLog,
  TenantOrganization,
  UserProfile,
} from "@/lib/types";
import {
  Building2,
  ChefHat,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Store,
  UserCog,
} from "lucide-react";
import { Button, Card, StatusChip, ThemeToggle } from "@/components/ui/m3";
import { StackLyraLogo } from "@/components/ui/StackLyraLogo";

interface AuthScreenProps {
  /** Kept for compatibility; the sign-in screen no longer lists anyone. */
  users?: UserProfile[];
  activeSession?: ActiveSession | null;
  onAuthSuccess: (data: {
    user: UserProfile;
    tenant?: TenantOrganization;
    activeSession: ActiveSession;
    sessionAuditLogs: SessionAuditLog[];
  }) => void;
}

const LAST_WORKSPACE_KEY = "stacklyra:last-workspace";
const cleanSlug = (v: string) => v.toLowerCase().replace(/[^a-z0-9-]/g, "");

const ROLES = [
  {
    icon: ShieldCheck,
    title: "Owner",
    text: "Full access: menu, stock, staff, sales, purchasing, accounts and settings.",
  },
  {
    icon: UserCog,
    title: "Manager",
    text: "Runs the floor: POS, discounts, menu prices, stock and purchasing.",
  },
  {
    icon: ChefHat,
    title: "Cashier",
    text: "Takes orders and payments on the POS terminal.",
  },
];

/**
 * One sign-in for everyone in a workspace: workspace ID + username + password. The role on the
 * account (owner, manager, cashier) decides what the person sees after signing in.
 * Workspaces are created by StackLyra from the platform console, not from here.
 */
export default function AuthScreen({ onAuthSuccess }: AuthScreenProps) {
  const [workspace, setWorkspace] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [workspaceFromLink, setWorkspaceFromLink] = useState(false);

  // Pre-fill the workspace from a shared link (?workspace=…) or the last one used on this device.
  useEffect(() => {
    try {
      const fromLink = cleanSlug(new URLSearchParams(window.location.search).get("workspace") || "");
      if (fromLink) {
        setWorkspace(fromLink);
        setWorkspaceFromLink(true);
        return;
      }
      const saved = cleanSlug(localStorage.getItem(LAST_WORKSPACE_KEY) || "");
      if (saved) setWorkspace(saved);
    } catch {
      // Storage unavailable: the field simply starts empty.
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!workspace || !username.trim() || !password) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "LOGIN", tenantSlug: workspace, username: username.trim(), password }),
        signal: AbortSignal.timeout(30_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Sign-in failed. Try again.");
        setPassword("");
        return;
      }
      try {
        localStorage.setItem(LAST_WORKSPACE_KEY, workspace);
      } catch {
        // Not remembering the workspace is fine.
      }
      onAuthSuccess({
        user: data.user,
        tenant: data.tenant,
        activeSession: data.activeSession,
        sessionAuditLogs: data.sessionAuditLogs || [],
      });
    } catch (err) {
      setError(
        err instanceof DOMException && err.name === "TimeoutError"
          ? "The server took too long to answer. Try again."
          : "No connection. Check your internet and try again."
      );
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    "w-full h-12 px-3.5 rounded-[10px] bg-md-surface-container-lowest border border-md-outline-variant/85 focus:border-md-primary focus:ring-3 focus:ring-md-primary/12 text-sm text-md-on-surface placeholder:text-md-on-surface-variant/60 outline-none transition-all";

  return (
    <div className="min-h-screen m3-expressive-canvas flex items-center justify-center p-4 sm:p-8">
      <div className="max-w-5xl w-full bg-md-surface-container-lowest border-0 shadow-(--md-elevation-3) rounded-[32px] overflow-hidden grid grid-cols-1 lg:grid-cols-12 md-anim-rise">
        {/* Left: brand and what each role can do */}
        <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-between gap-8 border-b lg:border-b-0 lg:border-r border-md-divider order-2 lg:order-1">
          <div>
            <div className="flex items-start justify-between gap-4 mb-8">
              <div className="flex items-center gap-4">
                <StackLyraLogo size={52} className="shrink-0 drop-shadow-xs" />
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="font-display text-[26px] leading-[30px] font-extrabold text-md-on-surface tracking-tight">
                      StackLyra ERP
                    </h1>
                    <StatusChip label="Restaurants & Retail" variant="primary" />
                  </div>
                  <p className="text-sm text-md-on-surface-variant mt-0.5">
                    POS, menu, stock, purchasing, khata and PRA invoicing in one place
                  </p>
                </div>
              </div>
              <ThemeToggle />
            </div>

            <h2 className="text-xs font-medium uppercase tracking-wider text-md-on-surface-variant mb-3">
              Everyone signs in here
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {ROLES.map(({ icon: Icon, title, text }) => (
                <Card key={title} variant="tonal" className="p-4! space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-md-primary-container text-md-on-primary-container flex items-center justify-center">
                    <Icon className="w-4.5 h-4.5" strokeWidth={1.8} />
                  </div>
                  <div className="text-sm font-semibold text-md-on-surface">{title}</div>
                  <p className="text-xs text-md-on-surface-variant leading-relaxed">{text}</p>
                </Card>
              ))}
            </div>
          </div>

          <div className="space-y-3 text-xs text-md-on-surface-variant">
            <div className="flex items-start gap-2.5">
              <Store className="w-4 h-4 shrink-0 mt-0.5 text-md-primary" strokeWidth={1.8} />
              <p>
                <span className="font-medium text-md-on-surface">Staff:</span> your owner or manager gives you your workspace
                ID, username and password. Forgot your password? Ask your owner to set a new one.
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <Building2 className="w-4 h-4 shrink-0 mt-0.5 text-md-primary" strokeWidth={1.8} />
              <p>
                <span className="font-medium text-md-on-surface">New business?</span> Contact StackLyra to get your
                workspace set up.
              </p>
            </div>
          </div>
        </div>

        {/* Right: the sign-in form */}
        <div className="lg:col-span-5 bg-md-surface-container-low p-6 sm:p-10 flex flex-col justify-center order-1 lg:order-2">
          <form onSubmit={handleSubmit} className="space-y-4 max-w-xs mx-auto w-full">
            <div className="text-center">
              <div className="w-13 h-13 rounded-[18px] bg-md-primary text-md-on-primary shadow-[0_6px_16px_rgba(255,91,31,0.32)] flex items-center justify-center mx-auto mb-3.5">
                <Lock className="w-5 h-5" strokeWidth={2} />
              </div>
              <h3 className="font-display text-[24px] leading-[30px] font-bold text-md-on-surface">Sign in</h3>
              <p className="text-sm text-md-on-surface-variant mt-1">Owners, managers and cashiers</p>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-md-error-container text-md-on-error-container text-xs text-center font-medium leading-relaxed"
              >
                {error}
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="signin-workspace" className="block text-xs font-medium text-md-on-surface-variant">
                Workspace ID
              </label>
              <input
                id="signin-workspace"
                type="text"
                required
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={workspace}
                onChange={(e) => {
                  setError("");
                  setWorkspaceFromLink(false);
                  setWorkspace(cleanSlug(e.target.value));
                }}
                placeholder="e.g. bilal-traders"
                className={`${inputClass} font-mono`}
              />
              {workspaceFromLink && (
                <p className="text-[11px] text-md-on-surface-variant">Filled in from your sign-in link.</p>
              )}
            </div>

            <div className="space-y-1">
              <label htmlFor="signin-username" className="block text-xs font-medium text-md-on-surface-variant">
                Username
              </label>
              <input
                id="signin-username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                value={username}
                onChange={(e) => {
                  setError("");
                  setUsername(e.target.value);
                }}
                placeholder="Your username or email"
                className={inputClass}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="signin-password" className="block text-xs font-medium text-md-on-surface-variant">
                Password
              </label>
              <div className="relative flex items-center rounded-[10px] bg-md-surface-container-lowest border border-md-outline-variant/85 focus-within:border-md-primary focus-within:ring-3 focus-within:ring-md-primary/12 transition-all">
                <input
                  id="signin-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => {
                    setError("");
                    setPassword(e.target.value);
                  }}
                  placeholder="Your password"
                  className="w-full h-12 pl-3.5 pr-11 rounded-[inherit] bg-transparent text-sm text-md-on-surface placeholder:text-md-on-surface-variant/60 outline-none"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="border-0 absolute right-2 w-8 h-8 rounded-full flex items-center justify-center text-md-on-surface-variant hover:bg-md-surface-container-high"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" strokeWidth={1.8} /> : <Eye className="w-4 h-4" strokeWidth={1.8} />}
                </button>
              </div>
            </div>

            <Button
              type="submit"
              variant="filled"
              size="lg"
              disabled={loading || !workspace || !username.trim() || !password}
              className="w-full"
            >
              {loading ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
