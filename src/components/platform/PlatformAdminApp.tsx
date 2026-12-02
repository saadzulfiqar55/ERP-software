"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  Activity,
  Building2,
  Copy,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  M3Select,
  OutlinedTextField,
  SegmentedButton,
  StatusChip,
  type StatusChipVariant,
} from "@/components/ui/m3";
import { StackLyraLogo } from "@/components/ui/StackLyraLogo";
import { WorkspacesPanel, type WorkspaceRow, type PlanOption } from "@/components/platform/WorkspacesPanel";

// ---------------------------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------------------------

class ApiError extends Error {
  constructor(message: string, public status: number, public restart = false) {
    super(message);
  }
}

async function api<T = Record<string, unknown>>(path: string, body?: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ApiError(
      err instanceof DOMException && err.name === "TimeoutError"
        ? "The server took too long to answer. Try again."
        : "No connection. Check your internet and try again.",
      0
    );
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      String(data.error || `Request failed (error ${res.status}).`),
      res.status,
      Boolean(data.restart)
    );
  }
  return data as T;
}

interface AdminInfo {
  username: string;
  email: string;
  name: string;
}
interface TenantRow {
  id: string;
  slug: string;
  name: string;
  segment: string;
  ownerEmail: string;
  planId: string;
  status: string;
  createdAt?: string;
  billingCycle?: string;
  currentPeriodEnd?: string;
}
interface ConsoleData {
  tenants: WorkspaceRow[];
  plans: PlanOption[];
  audit: { id: string; at: string; event: string; ip: string; details: string; username: string | null }[];
  sessions: { id: string; createdAt: string; lastSeenAt: string; ip: string; userAgent: string }[];
}

type Stage =
  | { kind: "loading" }
  | { kind: "password"; notice?: string }
  | { kind: "totp" }
  | { kind: "enroll"; secret: string; otpauthUri: string }
  | { kind: "recovery-codes"; codes: string[]; admin: AdminInfo; expiresAt: string }
  | { kind: "console"; admin: AdminInfo; expiresAt: string };

const STATUS_VARIANT: Record<string, StatusChipVariant> = {
  ACTIVE: "success",
  TRIALING: "primary",
  PAST_DUE: "warning",
  SUSPENDED: "error",
};

const fmtDateTime = (iso?: string) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

function CodeInput({
  value,
  onChange,
  autoFocus,
  label = "6-digit code",
}: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  label?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-md-on-surface-variant">{label}</span>
      <input
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        className="mt-1 w-full h-14 rounded-2xl border border-md-outline-variant bg-md-surface-container-lowest text-center font-mono text-2xl tracking-[0.5em] text-md-on-surface focus:border-md-primary outline-none"
        aria-label={label}
      />
    </label>
  );
}

function Alert({ children, tone = "error" }: { children: React.ReactNode; tone?: "error" | "info" | "success" }) {
  const cls =
    tone === "error"
      ? "bg-md-error-container text-md-on-error-container"
      : tone === "success"
      ? "bg-md-success-container text-md-on-success-container"
      : "bg-md-secondary-container text-md-on-secondary-container";
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-2xl px-4 py-3 text-sm ${cls}`}>
      {children}
    </div>
  );
}

/**
 * QR code for the authenticator app, drawn in the browser: the 2FA key is never sent to a
 * third-party QR service. Always dark-on-white so phone cameras read it in dark mode too.
 */
function TotpQrCode({ uri }: { uri: string }) {
  const [dataUrl, setDataUrl] = useState("");
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(uri, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 192,
      color: { dark: "#111111", light: "#ffffff" },
    })
      .then((url) => {
        if (alive) setDataUrl(url);
      })
      .catch(() => {
        if (alive) setDataUrl("");
      });
    return () => {
      alive = false;
    };
  }, [uri]);
  if (!dataUrl) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- locally generated TOTP QR data URL
    <img
      src={dataUrl}
      alt="QR code to add StackLyra Platform to your authenticator app"
      className="w-48 h-48 p-2 rounded-xl bg-white shadow-(--md-elevation-1)"
    />
  );
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="tonal"
      size="sm"
      icon={<Copy className="w-4 h-4" />}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          // Clipboard blocked: the text is visible to copy by hand.
        }
      }}
    >
      {copied ? "Copied" : label}
    </Button>
  );
}

// ---------------------------------------------------------------------------------------------
// Sign-in flow
// ---------------------------------------------------------------------------------------------

function AuthCard({ children, title, subtitle }: { children: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="min-h-dvh flex items-center justify-center p-4 bg-md-surface">
      <div className="w-full max-w-md md-anim-rise">
        <div className="flex items-center gap-3 mb-6 justify-center">
          <StackLyraLogo />
          <span className="text-sm font-medium text-md-on-surface-variant">Platform Console</span>
        </div>
        <Card className="space-y-5 p-7! shadow-(--md-elevation-2)">
          <div>
            <h1 className="text-2xl font-normal text-md-on-surface">{title}</h1>
            {subtitle && <p className="text-sm text-md-on-surface-variant mt-1">{subtitle}</p>}
          </div>
          {children}
        </Card>
        <p className="text-center text-xs text-md-on-surface-variant mt-6">
          This area is for StackLyra operators only. Workspace users sign in at the main app.
        </p>
      </div>
    </div>
  );
}

export function PlatformAdminApp() {
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [savedCodes, setSavedCodes] = useState(false);

  const backToPassword = useCallback((notice?: string) => {
    setCode("");
    setRecoveryCode("");
    setUseRecovery(false);
    setPassword("");
    setStage({ kind: "password", notice });
  }, []);

  useEffect(() => {
    api<{ authenticated: boolean; admin?: AdminInfo; expiresAt?: string; setupRequired?: boolean }>("/api/platform/auth")
      .then((d) => {
        if (d.authenticated && d.admin) setStage({ kind: "console", admin: d.admin, expiresAt: d.expiresAt || "" });
        else
          setStage({
            kind: "password",
            notice: d.setupRequired
              ? "First-time setup: sign in with the StackLyra owner account. You'll then set up two-factor authentication."
              : undefined,
          });
      })
      .catch((e) => {
        setError(e.message);
        setStage({ kind: "password" });
      });
  }, []);

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    setError("");
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ApiError && e.restart) backToPassword(e.message);
      else setError(e instanceof Error ? e.message : "Something went wrong.");
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    const d = await run(() =>
      api<{ next: "TOTP" | "ENROLL"; secret?: string; otpauthUri?: string }>("/api/platform/auth", {
        action: "LOGIN",
        username,
        password,
      })
    );
    if (!d) return;
    setPassword("");
    setCode("");
    if (d.next === "ENROLL") setStage({ kind: "enroll", secret: d.secret!, otpauthUri: d.otpauthUri! });
    else setStage({ kind: "totp" });
  }

  async function submitTotp(e: React.FormEvent) {
    e.preventDefault();
    const d = await run(() =>
      api<{ admin: AdminInfo; expiresAt: string; recoveryCodesLeft?: number }>(
        "/api/platform/auth",
        useRecovery ? { action: "VERIFY", recoveryCode } : { action: "VERIFY", code }
      )
    );
    if (!d) {
      setCode("");
      return;
    }
    setStage({ kind: "console", admin: d.admin, expiresAt: d.expiresAt });
    if (typeof d.recoveryCodesLeft === "number") {
      setTimeout(
        () =>
          alert(
            `You signed in with a recovery code. ${d.recoveryCodesLeft} left. Create new codes under Security if you're running low.`
          ),
        50
      );
    }
  }

  async function submitEnroll(e: React.FormEvent) {
    e.preventDefault();
    const d = await run(() =>
      api<{ admin: AdminInfo; expiresAt: string; recoveryCodes: string[] }>("/api/platform/auth", {
        action: "ENROLL",
        code,
      })
    );
    if (!d) {
      setCode("");
      return;
    }
    setSavedCodes(false);
    setStage({ kind: "recovery-codes", codes: d.recoveryCodes, admin: d.admin, expiresAt: d.expiresAt });
  }

  // ---- render ------------------------------------------------------------------------------
  if (stage.kind === "loading") {
    return (
      <div className="min-h-dvh flex items-center justify-center text-sm text-md-on-surface-variant">Loading…</div>
    );
  }

  if (stage.kind === "password") {
    return (
      <AuthCard title="Sign in" subtitle="StackLyra platform administration">
        {stage.notice && <Alert tone="info">{stage.notice}</Alert>}
        {error && <Alert>{error}</Alert>}
        <form className="space-y-4" onSubmit={submitPassword}>
          <OutlinedTextField label="Username or email" value={username} onChange={setUsername} required />
          <OutlinedTextField label="Password" type="password" value={password} onChange={setPassword} required />
          <Button type="submit" className="w-full" size="lg" disabled={busy || !username || !password}>
            {busy ? "Checking…" : "Continue"}
          </Button>
        </form>
      </AuthCard>
    );
  }

  if (stage.kind === "totp") {
    return (
      <AuthCard
        title="Two-factor authentication"
        subtitle={useRecovery ? "Enter one of your saved recovery codes." : "Enter the 6-digit code from your authenticator app."}
      >
        {error && <Alert>{error}</Alert>}
        <form className="space-y-4" onSubmit={submitTotp}>
          {useRecovery ? (
            <OutlinedTextField label="Recovery code" mono placeholder="xxxxx-xxxxx" value={recoveryCode} onChange={setRecoveryCode} />
          ) : (
            <CodeInput value={code} onChange={setCode} autoFocus />
          )}
          <Button
            type="submit"
            className="w-full"
            size="lg"
            disabled={busy || (useRecovery ? recoveryCode.trim().length < 10 : code.length !== 6)}
          >
            {busy ? "Verifying…" : "Verify"}
          </Button>
        </form>
        <div className="flex justify-between text-sm">
          <button type="button" className="text-md-primary font-medium" onClick={() => { setUseRecovery((v) => !v); setError(""); }}>
            {useRecovery ? "Use authenticator code" : "Lost your phone? Use a recovery code"}
          </button>
          <button type="button" className="text-md-on-surface-variant" onClick={() => backToPassword()}>
            Start over
          </button>
        </div>
      </AuthCard>
    );
  }

  if (stage.kind === "enroll") {
    const grouped = stage.secret.match(/.{1,4}/g)?.join(" ") || stage.secret;
    return (
      <AuthCard title="Set up two-factor authentication" subtitle="Required for the platform console. It takes about a minute.">
        {error && <Alert>{error}</Alert>}
        <ol className="space-y-4 text-sm text-md-on-surface">
          <li className="flex gap-3">
            <span className="w-6 h-6 rounded-full bg-md-primary-container text-md-on-primary-container text-xs font-semibold flex items-center justify-center shrink-0">1</span>
            <span>
              Install an authenticator app on your phone: Google Authenticator, Microsoft Authenticator, Authy or
              1Password.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="w-6 h-6 rounded-full bg-md-primary-container text-md-on-primary-container text-xs font-semibold flex items-center justify-center shrink-0">2</span>
            <div className="space-y-2 min-w-0 flex-1">
              <span>In the app, choose <b>Add account → Scan a QR code</b> and scan this:</span>
              <div className="flex justify-center py-1">
                <TotpQrCode uri={stage.otpauthUri} />
              </div>
              <span className="block text-xs text-md-on-surface-variant">
                Can&apos;t scan? Choose <b>Enter a setup key</b> instead and type:
              </span>
              <div className="rounded-xl bg-md-surface-container-low p-3 space-y-1.5">
                <div className="text-xs text-md-on-surface-variant">Account name: <b className="text-md-on-surface">StackLyra Platform</b></div>
                <div className="font-mono text-sm break-all text-md-on-surface select-all">{grouped}</div>
                <div className="text-xs text-md-on-surface-variant">Type: time-based</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={stage.secret} label="Copy key" />
                <a
                  href={stage.otpauthUri}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-medium text-md-primary hover:bg-md-primary-container/35"
                >
                  <Smartphone className="w-4 h-4" /> On this phone? Open in app
                </a>
              </div>
            </div>
          </li>
          <li className="flex gap-3">
            <span className="w-6 h-6 rounded-full bg-md-primary-container text-md-on-primary-container text-xs font-semibold flex items-center justify-center shrink-0">3</span>
            <span>Enter the 6-digit code the app shows.</span>
          </li>
        </ol>
        <form className="space-y-4" onSubmit={submitEnroll}>
          <CodeInput value={code} onChange={setCode} autoFocus />
          <Button type="submit" className="w-full" size="lg" disabled={busy || code.length !== 6}>
            {busy ? "Verifying…" : "Turn on two-factor authentication"}
          </Button>
        </form>
        <p className="text-xs text-md-on-surface-variant">This setup expires in 5 minutes. If it does, sign in again for a new key.</p>
      </AuthCard>
    );
  }

  if (stage.kind === "recovery-codes") {
    const text = stage.codes.join("\n");
    return (
      <AuthCard
        title="Save your recovery codes"
        subtitle="If you lose your phone, each code lets you sign in once. They won't be shown again."
      >
        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-md-surface-container-low p-4 font-mono text-sm text-md-on-surface select-all">
          {stage.codes.map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={text} label="Copy codes" />
          <Button
            variant="tonal"
            size="sm"
            onClick={() => {
              const blob = new Blob([`StackLyra platform recovery codes\nEach code works once.\n\n${text}\n`], { type: "text/plain" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "stacklyra-platform-recovery-codes.txt";
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            Download
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm text-md-on-surface">
          <input type="checkbox" checked={savedCodes} onChange={(e) => setSavedCodes(e.target.checked)} className="w-4 h-4" />
          I've stored these somewhere safe (password manager or printed)
        </label>
        <Button
          className="w-full"
          size="lg"
          disabled={!savedCodes}
          onClick={() => setStage({ kind: "console", admin: stage.admin, expiresAt: stage.expiresAt })}
        >
          Continue to console
        </Button>
      </AuthCard>
    );
  }

  return <Console admin={stage.admin} expiresAt={stage.expiresAt} onSignedOut={backToPassword} />;
}

// ---------------------------------------------------------------------------------------------
// Console
// ---------------------------------------------------------------------------------------------

function Console({
  admin,
  expiresAt,
  onSignedOut,
}: {
  admin: AdminInfo;
  expiresAt: string;
  onSignedOut: (notice?: string) => void;
}) {
  const [data, setData] = useState<ConsoleData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"ORGS" | "SECURITY" | "ACTIVITY">("ORGS");
  const [busy, setBusy] = useState(false);
  const [securityDialog, setSecurityDialog] = useState<null | "codes" | "password">(null);
  const [secCode, setSecCode] = useState("");
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [secError, setSecError] = useState("");

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) {
        onSignedOut("Your session ended (signed out, timed out after 30 minutes idle, or reached its 8-hour limit). Sign in again.");
        return;
      }
      setError(e instanceof Error ? e.message : "Something went wrong.");
    },
    [onSignedOut]
  );

  const load = useCallback(async () => {
    try {
      setError("");
      setData(await api<ConsoleData>("/api/platform/tenants"));
    } catch (e) {
      handleError(e);
    }
  }, [handleError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function signOut(all: boolean) {
    try {
      await api("/api/platform/auth", { action: all ? "LOGOUT_ALL" : "LOGOUT" });
    } catch {
      // Cookie is cleared either way.
    }
    onSignedOut(all ? "Signed out on every device." : "Signed out.");
  }

  const runTenantAction = useCallback(
    async (body: Record<string, unknown>) => {
      try {
        const next = await api<ConsoleData & Record<string, unknown>>("/api/platform/tenants", body);
        setData(next);
        return next;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          handleError(e);
          return null;
        }
        throw e;
      }
    },
    [handleError]
  );

  const checkSlug = useCallback(async (slug: string) => {
    try {
      const r = await api<{ available: boolean }>(`/api/platform/tenants?checkSlug=${encodeURIComponent(slug)}`);
      return r.available;
    } catch {
      return null;
    }
  }, []);

  async function submitSecurity() {
    setBusy(true);
    setSecError("");
    try {
      if (securityDialog === "codes") {
        const d = await api<{ recoveryCodes: string[] }>("/api/platform/auth", { action: "REGENERATE_RECOVERY_CODES", code: secCode });
        setNewCodes(d.recoveryCodes);
      } else {
        await api("/api/platform/auth", { action: "CHANGE_PASSWORD", currentPassword: curPw, newPassword: newPw, code: secCode });
        setSecurityDialog(null);
        setNotice("Password changed. Every other session was signed out.");
        void load();
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && /sign-in required/i.test(e.message)) handleError(e);
      else setSecError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
      setSecCode("");
    }
  }

  const counts = useMemo(() => {
    const c = { total: 0, ACTIVE: 0, TRIALING: 0, PAST_DUE: 0, SUSPENDED: 0, PAUSED: 0, DELETED: 0 } as Record<string, number>;
    for (const t of data?.tenants ?? []) {
      if (t.status !== "DELETED") c.total++;
      c[t.status] = (c[t.status] || 0) + 1;
    }
    return c;
  }, [data]);

  return (
    <div className="min-h-dvh bg-md-surface">
      <header className="sticky top-0 z-20 bg-md-surface/85 backdrop-blur-md border-b border-md-divider">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center gap-3">
          <StackLyraLogo />
          <span className="hidden sm:inline text-sm font-medium text-md-on-surface-variant">Platform Console</span>
          <StatusChip label="2FA verified" variant="success" />
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden md:inline text-xs text-md-on-surface-variant">
              {admin.name} · session ends {fmtDateTime(expiresAt)}
            </span>
            <Button variant="tonal" size="sm" icon={<LogOut className="w-4 h-4" />} onClick={() => void signOut(false)}>
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6 md-anim-rise">
        {error && <Alert>{error}</Alert>}
        {notice && (
          <Alert tone="success">
            <div className="flex justify-between gap-3">
              <span>{notice}</span>
              <button type="button" className="text-xs underline" onClick={() => setNotice("")}>Dismiss</button>
            </div>
          </Alert>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            ["Workspaces", counts.total, "primary"],
            ["Active (paid)", counts.ACTIVE, "success"],
            ["On trial", counts.TRIALING, "primary"],
            ["Paused / unpaid", (counts.PAUSED || 0) + (counts.PAST_DUE || 0) + (counts.SUSPENDED || 0), "warning"],
          ].map(([label, value]) => (
            <Card key={String(label)} className="p-5!">
              <div className="text-xs font-medium text-md-on-surface-variant">{label}</div>
              <div className="text-3xl text-md-on-surface tabular-nums mt-1">{data ? value : "—"}</div>
            </Card>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedButton
            value={tab}
            onChange={setTab}
            options={[
              { value: "ORGS", label: "Workspaces", icon: <Building2 className="w-3.5 h-3.5" /> },
              { value: "SECURITY", label: "Security", icon: <ShieldCheck className="w-3.5 h-3.5" /> },
              { value: "ACTIVITY", label: "Activity", icon: <Activity className="w-3.5 h-3.5" /> },
            ]}
          />
          <Button variant="text" size="sm" icon={<RefreshCw className="w-4 h-4" />} onClick={() => void load()}>
            Refresh
          </Button>
        </div>

        {tab === "ORGS" && (
          <WorkspacesPanel
            tenants={data?.tenants ?? []}
            plans={data?.plans ?? []}
            loading={!data}
            appOrigin={typeof window !== "undefined" ? window.location.origin : ""}
            run={runTenantAction}
            checkSlug={checkSlug}
          />
        )}

        {tab === "SECURITY" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="space-y-4">
              <div className="flex items-center gap-2">
                <MonitorSmartphone className="w-5 h-5 text-md-primary" />
                <h2 className="text-base font-medium text-md-on-surface">Signed-in sessions</h2>
              </div>
              <ul className="space-y-2">
                {(data?.sessions ?? []).map((s) => (
                  <li key={s.id} className="rounded-xl bg-md-surface-container-low px-3 py-2 text-xs">
                    <div className="text-md-on-surface truncate">{s.userAgent || "Unknown browser"}</div>
                    <div className="text-md-on-surface-variant">
                      {s.ip} · signed in {fmtDateTime(s.createdAt)} · last active {fmtDateTime(s.lastSeenAt)}
                    </div>
                  </li>
                ))}
              </ul>
              <Button variant="outlined" icon={<LogOut className="w-4 h-4" />} onClick={() => void signOut(true)}>
                Sign out everywhere
              </Button>
              <p className="text-xs text-md-on-surface-variant">
                Sessions end after 30 minutes without activity and always after 8 hours.
              </p>
            </Card>
            <Card className="space-y-4">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-md-primary" />
                <h2 className="text-base font-medium text-md-on-surface">Sign-in protection</h2>
              </div>
              <p className="text-sm text-md-on-surface-variant">
                Two-factor authentication is on for <b>{admin.username}</b>. Each change below needs a current code from
                your authenticator app.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="tonal" onClick={() => { setSecError(""); setNewCodes(null); setSecurityDialog("codes"); }}>
                  New recovery codes
                </Button>
                <Button variant="tonal" onClick={() => { setSecError(""); setCurPw(""); setNewPw(""); setSecurityDialog("password"); }}>
                  Change password
                </Button>
              </div>
            </Card>
          </div>
        )}

        {tab === "ACTIVITY" && (
          <Card className="p-0! overflow-hidden">
            {(data?.audit ?? []).length === 0 ? (
              <EmptyState icon={<Activity className="w-6 h-6" />} title="No activity yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="md-table w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-md-divider text-xs font-medium text-md-on-surface-variant">
                      <th className="py-3 px-4">When</th>
                      <th className="py-3 px-3">Event</th>
                      <th className="py-3 px-3 hidden md:table-cell">Who / IP</th>
                      <th className="py-3 px-4">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-md-divider">
                    {data!.audit.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2.5 px-4 text-xs whitespace-nowrap text-md-on-surface-variant">{fmtDateTime(a.at)}</td>
                        <td className="py-2.5 px-3">
                          <StatusChip label={a.event.replace(/_/g, " ").toLowerCase()} variant={/FAILED|LOCK/.test(a.event) ? "error" : "neutral"} />
                        </td>
                        <td className="py-2.5 px-3 hidden md:table-cell text-xs text-md-on-surface-variant">
                          {a.username || "—"} · {a.ip}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-md-on-surface">{a.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </main>

      <Dialog
        open={securityDialog !== null}
        onClose={() => { setSecurityDialog(null); setNewCodes(null); }}
        dismissible={!busy}
        size="sm"
        icon={<KeyRound className="w-5 h-5" />}
        title={securityDialog === "codes" ? "New recovery codes" : "Change password"}
        description={
          securityDialog === "codes"
            ? newCodes
              ? "Your old codes no longer work. Store these somewhere safe."
              : "This replaces all your existing recovery codes."
            : "Every other signed-in session will be signed out."
        }
        footer={
          newCodes ? (
            <Button onClick={() => { setSecurityDialog(null); setNewCodes(null); }}>Done</Button>
          ) : (
            <>
              <Button variant="text" onClick={() => setSecurityDialog(null)} disabled={busy}>Cancel</Button>
              <Button
                onClick={() => void submitSecurity()}
                disabled={busy || secCode.length !== 6 || (securityDialog === "password" && (!curPw || newPw.length < 12))}
              >
                {busy ? "Saving…" : securityDialog === "codes" ? "Create new codes" : "Change password"}
              </Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          {secError && <Alert>{secError}</Alert>}
          {newCodes ? (
            <>
              <div className="grid grid-cols-2 gap-2 rounded-2xl bg-md-surface-container-low p-4 font-mono text-sm select-all">
                {newCodes.map((c) => <span key={c}>{c}</span>)}
              </div>
              <CopyButton text={newCodes.join("\n")} label="Copy codes" />
            </>
          ) : (
            <>
              {securityDialog === "password" && (
                <>
                  <OutlinedTextField label="Current password" type="password" value={curPw} onChange={setCurPw} />
                  <OutlinedTextField label="New password (12+ characters)" type="password" value={newPw} onChange={setNewPw} />
                </>
              )}
              <CodeInput value={secCode} onChange={setSecCode} label="Code from your authenticator app" />
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}
