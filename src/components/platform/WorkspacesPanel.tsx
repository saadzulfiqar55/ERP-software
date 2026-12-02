"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Copy,
  KeyRound,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  FilterChip,
  M3Select,
  OutlinedTextField,
  StatusChip,
  type StatusChipVariant,
} from "@/components/ui/m3";

export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  segment: string;
  ownerEmail: string;
  ownerUsername: string;
  ownerName: string;
  staffCount: number;
  planId: string;
  status: string;
  createdAt?: string;
  billingCycle?: string;
  protected?: boolean;
}

export interface PlanOption {
  id: string;
  name: string;
  monthlyPricePkr?: number;
}

const STATUS_META: Record<string, { label: string; variant: StatusChipVariant }> = {
  ACTIVE: { label: "Active", variant: "success" },
  TRIALING: { label: "Trial", variant: "primary" },
  PAST_DUE: { label: "Payment due", variant: "warning" },
  SUSPENDED: { label: "Read-only (unpaid)", variant: "warning" },
  PAUSED: { label: "Paused", variant: "neutral" },
  DELETED: { label: "Deleted", variant: "error" },
};

type Filter = "ALL" | "LIVE" | "PAUSED" | "DELETED";
const FILTERS: Array<{ id: Filter; label: string; match: (s: string) => boolean }> = [
  { id: "LIVE", label: "Active & trial", match: (s) => !["PAUSED", "DELETED"].includes(s) },
  { id: "PAUSED", label: "Paused", match: (s) => s === "PAUSED" },
  { id: "DELETED", label: "Deleted", match: (s) => s === "DELETED" },
  { id: "ALL", label: "All", match: (s) => s !== "DELETED" },
];

const slugify = (v: string) =>
  v.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

const fmtDate = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";

function CopyLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-md-surface-container-low px-3 py-2">
      <div className="min-w-0">
        <div className="text-[11px] text-md-on-surface-variant">{label}</div>
        <div className="font-mono text-sm text-md-on-surface truncate select-all">{value}</div>
      </div>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            // Visible for manual copy.
          }
        }}
        className="h-8 px-3 rounded-full text-xs font-medium text-md-primary hover:bg-md-primary-container/40 inline-flex items-center gap-1"
      >
        <Copy className="w-3.5 h-3.5" />
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

type Action = (body: Record<string, unknown>) => Promise<Record<string, unknown> | null>;

const EMPTY_FORM = {
  organizationName: "",
  slug: "",
  segment: "RESTAURANT",
  planId: "growth",
  status: "ACTIVE",
  billingCycle: "MONTHLY",
  ownerName: "",
  ownerEmail: "",
  ownerUsername: "",
  password: "",
};

/** Platform console: create, pause, delete, restore and erase customer workspaces. */
export function WorkspacesPanel({
  tenants,
  plans,
  loading,
  appOrigin,
  run,
  checkSlug,
}: {
  tenants: WorkspaceRow[];
  plans: PlanOption[];
  loading: boolean;
  appOrigin: string;
  /** Posts to /api/platform/tenants and returns the response; throws with a readable message. */
  run: Action;
  checkSlug: (slug: string) => Promise<boolean | null>;
}) {
  const [filter, setFilter] = useState<Filter>("LIVE");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugState, setSlugState] = useState<"idle" | "checking" | "free" | "taken">("idle");
  const [created, setCreated] = useState<null | { name: string; slug: string; ownerUsername: string; password: string }>(null);

  const [planFor, setPlanFor] = useState<null | { row: WorkspaceRow; planId: string; status: string; billingCycle: string }>(null);
  const [confirm, setConfirm] = useState<null | { kind: "PAUSE" | "RESUME" | "DELETE" | "RESTORE"; row: WorkspaceRow }>(null);
  const [eraseFor, setEraseFor] = useState<null | { row: WorkspaceRow; typed: string }>(null);
  const [resetFor, setResetFor] = useState<null | { row: WorkspaceRow; result?: { username: string; password: string } }>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const f = FILTERS.find((x) => x.id === filter)!;
    return tenants
      .filter((t) => f.match(t.status))
      .filter((t) => !q || [t.name, t.slug, t.ownerEmail, t.ownerUsername, t.ownerName].some((v) => v?.toLowerCase().includes(q)));
  }, [tenants, filter, query]);

  // Live "is this workspace ID free?" check while typing.
  useEffect(() => {
    if (!createOpen) return;
    const slug = form.slug;
    if (slug.length < 2) {
      setSlugState("idle");
      return;
    }
    setSlugState("checking");
    const t = setTimeout(async () => {
      const free = await checkSlug(slug);
      setSlugState(free === null ? "idle" : free ? "free" : "taken");
    }, 400);
    return () => clearTimeout(t);
  }, [form.slug, createOpen, checkSlug]);

  async function doRun(body: Record<string, unknown>) {
    setBusy(true);
    setDialogError("");
    try {
      return await run(body);
    } catch (e) {
      setDialogError(e instanceof Error ? e.message : "Something went wrong.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (form.password.length < 8) return setDialogError("Password must be at least 8 characters.");
    const res = await doRun({ action: "CREATE_TENANT", ...form });
    if (!res) return;
    const c = res.created as { name: string; slug: string; ownerUsername: string };
    setCreated({ ...c, password: form.password });
    setForm(EMPTY_FORM);
    setSlugTouched(false);
  }

  const signInLink = (slug: string) => `${appOrigin}/?workspace=${encodeURIComponent(slug)}`;

  return (
    <>
      <Card className="p-0! overflow-hidden">
        <div className="p-4 border-b border-md-divider flex flex-wrap items-center gap-3 justify-between">
          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <FilterChip
                key={f.id}
                label={`${f.label} (${tenants.filter((t) => f.match(t.status)).length})`}
                selected={filter === f.id}
                onClick={() => setFilter(f.id)}
              />
            ))}
          </div>
          <div className="flex items-center gap-2 flex-1 sm:flex-none justify-end">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-md-on-surface-variant" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, ID, owner…"
                aria-label="Search workspaces"
                className="w-full h-10 rounded-full bg-md-surface-container-low pl-9 pr-4 text-sm outline-none focus:ring-2 focus:ring-md-primary/30"
              />
            </div>
            <Button
              icon={<Plus className="w-4 h-4" />}
              onClick={() => {
                setDialogError("");
                setCreated(null);
                setCreateOpen(true);
              }}
            >
              New workspace
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-md-on-surface-variant">Loading workspaces…</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Building2 className="w-6 h-6" />}
            title={tenants.length === 0 ? "No workspaces yet" : "Nothing here"}
            subtitle={
              tenants.length === 0
                ? "Create a workspace for each business you sign up. The owner can then add their staff, menu and stock."
                : "No workspaces match this filter."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="md-table w-full text-left text-sm">
              <thead>
                <tr className="border-b border-md-divider text-xs font-medium text-md-on-surface-variant">
                  <th className="py-3 px-4">Workspace</th>
                  <th className="py-3 px-3 hidden md:table-cell">Owner sign-in</th>
                  <th className="py-3 px-3">Plan</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 hidden lg:table-cell">Users</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-md-divider">
                {filtered.map((t) => {
                  const meta = STATUS_META[t.status] || { label: t.status, variant: "neutral" as StatusChipVariant };
                  const deleted = t.status === "DELETED";
                  return (
                    <tr key={t.id}>
                      <td className="py-3 px-4">
                        <div className="font-medium text-md-on-surface">{t.name}</div>
                        <div className="text-xs font-mono text-md-on-surface-variant">
                          {t.slug} · since {fmtDate(t.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 px-3 hidden md:table-cell text-xs">
                        <div className="text-md-on-surface font-mono">{t.ownerUsername || "—"}</div>
                        <div className="text-md-on-surface-variant">{t.ownerEmail}</div>
                      </td>
                      <td className="py-3 px-3">
                        <StatusChip label={plans.find((p) => p.id === t.planId)?.name || t.planId} variant="primary" />
                      </td>
                      <td className="py-3 px-3">
                        <StatusChip label={meta.label} variant={meta.variant} />
                      </td>
                      <td className="py-3 px-3 hidden lg:table-cell text-xs text-md-on-surface-variant">{t.staffCount}</td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap justify-end gap-1">
                          {deleted ? (
                            <>
                              <Button size="sm" variant="tonal" icon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => setConfirm({ kind: "RESTORE", row: t })}>
                                Restore
                              </Button>
                              <Button size="sm" variant="text" className="text-md-error!" onClick={() => { setDialogError(""); setEraseFor({ row: t, typed: "" }); }}>
                                Erase
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="tonal"
                                onClick={() => {
                                  setDialogError("");
                                  setPlanFor({ row: t, planId: t.planId, status: t.status, billingCycle: t.billingCycle === "ANNUAL" ? "ANNUAL" : "MONTHLY" });
                                }}
                              >
                                Plan
                              </Button>
                              {t.status === "PAUSED" ? (
                                <Button size="sm" variant="text" icon={<Play className="w-3.5 h-3.5" />} onClick={() => setConfirm({ kind: "RESUME", row: t })}>
                                  Resume
                                </Button>
                              ) : (
                                <Button size="sm" variant="text" icon={<Pause className="w-3.5 h-3.5" />} onClick={() => setConfirm({ kind: "PAUSE", row: t })}>
                                  Pause
                                </Button>
                              )}
                              <Button size="sm" variant="text" icon={<KeyRound className="w-3.5 h-3.5" />} onClick={() => { setDialogError(""); setResetFor({ row: t }); }}>
                                Owner password
                              </Button>
                              {!t.protected && (
                                <Button size="sm" variant="text" className="text-md-error!" icon={<Trash2 className="w-3.5 h-3.5" />} onClick={() => setConfirm({ kind: "DELETE", row: t })}>
                                  Delete
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ---- New workspace ---- */}
      <Dialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setCreated(null);
        }}
        dismissible={!busy}
        size="lg"
        icon={<Building2 className="w-5 h-5" />}
        title={created ? "Workspace ready" : "New workspace"}
        description={
          created
            ? "Send these sign-in details to the owner. The password isn't shown again."
            : "Creates the business's workspace and its owner account with full access."
        }
        footer={
          created ? (
            <>
              <Button variant="text" onClick={() => setCreated(null)}>
                Create another
              </Button>
              <Button
                onClick={() => {
                  setCreateOpen(false);
                  setCreated(null);
                }}
              >
                Done
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="text"
                onClick={() => {
                  setCreateOpen(false);
                  setCreated(null);
                }}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button type="submit" form="create-workspace-form" disabled={busy || slugState === "taken"}>
                {busy ? "Creating…" : "Create workspace"}
              </Button>
            </>
          )
        }
      >
        {created ? (
          <div className="space-y-2.5">
            <CopyLine label="Sign-in link" value={signInLink(created.slug)} />
            <CopyLine label="Workspace ID" value={created.slug} />
            <CopyLine label="Username" value={created.ownerUsername} />
            <CopyLine label="Password" value={created.password} />
            <CopyLine
              label="Message to send"
              value={`Your StackLyra workspace for ${created.name} is ready. Sign in at ${signInLink(created.slug)} with username "${created.ownerUsername}" and the password provided. Please change it after signing in (Settings).`}
            />
          </div>
        ) : (
          <form id="create-workspace-form" onSubmit={submitCreate} className="space-y-5">
            {dialogError && (
              <div role="alert" className="rounded-2xl px-4 py-3 text-sm bg-md-error-container text-md-on-error-container">
                {dialogError}
              </div>
            )}
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-md-on-surface-variant mb-2">Business</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <OutlinedTextField
                  label="Business name"
                  required
                  placeholder="e.g. Bilal Traders"
                  value={form.organizationName}
                  onChange={(v) => setForm((f) => ({ ...f, organizationName: v, slug: slugTouched ? f.slug : slugify(v) }))}
                />
                <div>
                  <OutlinedTextField
                    label="Workspace ID (used to sign in)"
                    mono
                    required
                    placeholder="bilal-traders"
                    value={form.slug}
                    onChange={(v) => {
                      setSlugTouched(true);
                      setForm((f) => ({ ...f, slug: v.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40) }));
                    }}
                  />
                  <p className={`text-[11px] mt-1 ${slugState === "taken" ? "text-md-error" : "text-md-on-surface-variant"}`}>
                    {slugState === "checking"
                      ? "Checking…"
                      : slugState === "taken"
                      ? "Already in use. Choose another."
                      : slugState === "free"
                      ? "Available"
                      : "Lowercase letters, numbers and hyphens."}
                  </p>
                </div>
                <div>
                  <span className="text-xs font-medium text-md-on-surface-variant block mb-1.5">Business type</span>
                  <M3Select
                    ariaLabel="Business type"
                    value={form.segment}
                    options={[
                      { value: "RESTAURANT", label: "Restaurant / Cafe" },
                      { value: "RETAIL", label: "Retail shop" },
                      { value: "HYBRID", label: "Restaurant + retail" },
                    ]}
                    onChange={(v) => setForm((f) => ({ ...f, segment: v }))}
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-md-on-surface-variant mb-2">Subscription</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <span className="text-xs font-medium text-md-on-surface-variant block mb-1.5">Plan</span>
                  <M3Select
                    ariaLabel="Plan"
                    value={form.planId}
                    options={plans.map((p) => ({
                      value: p.id,
                      label: p.monthlyPricePkr ? `${p.name} · PKR ${p.monthlyPricePkr.toLocaleString()}/mo` : p.name,
                    }))}
                    onChange={(v) => setForm((f) => ({ ...f, planId: v }))}
                  />
                </div>
                <div>
                  <span className="text-xs font-medium text-md-on-surface-variant block mb-1.5">Start as</span>
                  <M3Select
                    ariaLabel="Start as"
                    value={form.status}
                    options={[
                      { value: "ACTIVE", label: "Active (paid)" },
                      { value: "TRIALING", label: "Free trial" },
                    ]}
                    onChange={(v) => setForm((f) => ({ ...f, status: v }))}
                  />
                </div>
                <div>
                  <span className="text-xs font-medium text-md-on-surface-variant block mb-1.5">Billing</span>
                  <M3Select
                    ariaLabel="Billing cycle"
                    value={form.billingCycle}
                    options={[
                      { value: "MONTHLY", label: "Monthly" },
                      { value: "ANNUAL", label: "Annual" },
                    ]}
                    onChange={(v) => setForm((f) => ({ ...f, billingCycle: v }))}
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-md-on-surface-variant mb-2">Owner (full access)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <OutlinedTextField label="Owner's full name" required value={form.ownerName} onChange={(v) => setForm((f) => ({ ...f, ownerName: v }))} />
                <OutlinedTextField label="Owner's email" type="email" required value={form.ownerEmail} onChange={(v) => setForm((f) => ({ ...f, ownerEmail: v }))} />
                <OutlinedTextField
                  label="Owner's username"
                  mono
                  required
                  placeholder="e.g. bilal"
                  value={form.ownerUsername}
                  onChange={(v) => setForm((f) => ({ ...f, ownerUsername: v.toLowerCase().replace(/[^a-z0-9._-]/g, "") }))}
                />
                <OutlinedTextField label="Temporary password (min 8)" type="password" required value={form.password} onChange={(v) => setForm((f) => ({ ...f, password: v }))} />
              </div>
            </div>
          </form>
        )}
      </Dialog>

      {/* ---- Plan ---- */}
      <Dialog
        open={planFor !== null}
        onClose={() => setPlanFor(null)}
        dismissible={!busy}
        size="sm"
        icon={<Building2 className="w-5 h-5" />}
        title={planFor ? `Plan for ${planFor.row.name}` : ""}
        footer={
          <>
            <Button variant="text" onClick={() => setPlanFor(null)} disabled={busy}>Cancel</Button>
            <Button
              disabled={busy}
              onClick={async () => {
                if (!planFor) return;
                const r = await doRun({ action: "UPDATE_SUBSCRIPTION", tenantId: planFor.row.id, planId: planFor.planId, status: planFor.row.status === "PAUSED" ? undefined : planFor.status, billingCycle: planFor.billingCycle });
                if (r) setPlanFor(null);
              }}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        }
      >
        {planFor && (
          <div className="space-y-4">
            <div>
              <span className="text-xs font-medium text-md-on-surface-variant block mb-1.5">Plan</span>
              <M3Select ariaLabel="Plan" value={planFor.planId} options={plans.map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => setPlanFor({ ...planFor, planId: v })} />
            </div>
            {planFor.row.status !== "PAUSED" && (
              <div>
                <span className="text-xs font-medium text-md-on-surface-variant block mb-1.5">Billing status</span>
                <M3Select
                  ariaLabel="Billing status"
                  value={planFor.status}
                  options={[
                    { value: "ACTIVE", label: "Active (paid)" },
                    { value: "TRIALING", label: "Free trial" },
                    { value: "PAST_DUE", label: "Payment due (still works)" },
                    { value: "SUSPENDED", label: "Unpaid: read-only" },
                  ]}
                  onChange={(v) => setPlanFor({ ...planFor, status: v })}
                />
              </div>
            )}
            <div>
              <span className="text-xs font-medium text-md-on-surface-variant block mb-1.5">Billing cycle</span>
              <M3Select ariaLabel="Billing cycle" value={planFor.billingCycle} options={[{ value: "MONTHLY", label: "Monthly" }, { value: "ANNUAL", label: "Annual" }]} onChange={(v) => setPlanFor({ ...planFor, billingCycle: v })} />
            </div>
          </div>
        )}
      </Dialog>

      {/* ---- Pause / resume / delete / restore ---- */}
      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        dismissible={!busy}
        size="sm"
        icon={confirm?.kind === "DELETE" ? <Trash2 className="w-5 h-5" /> : confirm?.kind === "PAUSE" ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
        title={
          confirm
            ? { PAUSE: "Pause", RESUME: "Resume", DELETE: "Delete", RESTORE: "Restore" }[confirm.kind] + ` ${confirm.row.name}?`
            : ""
        }
        description={
          confirm
            ? {
                PAUSE: "Everyone in this workspace is signed out within seconds and can't sign in until you resume it. Their data is kept.",
                RESUME: "The owner and staff can sign in again straight away.",
                DELETE: "Everyone is signed out and the workspace disappears for its users. You can restore it from the Deleted list, or erase it permanently later.",
                RESTORE: "The workspace comes back paused. Resume it when they should be able to sign in again.",
              }[confirm.kind]
            : undefined
        }
        footer={
          <>
            <Button variant="text" onClick={() => setConfirm(null)} disabled={busy}>Cancel</Button>
            <Button
              disabled={busy}
              className={confirm?.kind === "DELETE" ? "bg-md-error! text-md-surface!" : ""}
              onClick={async () => {
                if (!confirm) return;
                const r = await doRun({ action: confirm.kind, tenantId: confirm.row.id });
                if (r) setConfirm(null);
              }}
            >
              {busy ? "Working…" : confirm ? { PAUSE: "Pause workspace", RESUME: "Resume workspace", DELETE: "Delete workspace", RESTORE: "Restore workspace" }[confirm.kind] : ""}
            </Button>
          </>
        }
      />

      {/* ---- Erase permanently ---- */}
      <Dialog
        open={eraseFor !== null}
        onClose={() => setEraseFor(null)}
        dismissible={!busy}
        size="sm"
        icon={<Trash2 className="w-5 h-5" />}
        title={eraseFor ? `Erase ${eraseFor.row.name} permanently?` : ""}
        description="Every sale, invoice, ledger entry, product and staff account in this workspace is deleted for good. This cannot be undone."
        footer={
          <>
            <Button variant="text" onClick={() => setEraseFor(null)} disabled={busy}>Cancel</Button>
            <Button
              className="bg-md-error! text-md-surface!"
              disabled={busy || !eraseFor || eraseFor.typed !== eraseFor.row.slug}
              onClick={async () => {
                if (!eraseFor) return;
                const r = await doRun({ action: "ERASE", tenantId: eraseFor.row.id, confirmSlug: eraseFor.typed });
                if (r) setEraseFor(null);
              }}
            >
              {busy ? "Erasing…" : "Erase permanently"}
            </Button>
          </>
        }
      >
        {eraseFor && (
          <OutlinedTextField
            label={`Type "${eraseFor.row.slug}" to confirm`}
            mono
            value={eraseFor.typed}
            onChange={(v) => setEraseFor({ ...eraseFor, typed: v.trim().toLowerCase() })}
          />
        )}
      </Dialog>

      {/* ---- Owner password ---- */}
      <Dialog
        open={resetFor !== null}
        onClose={() => setResetFor(null)}
        dismissible={!busy}
        size="sm"
        icon={<KeyRound className="w-5 h-5" />}
        title={resetFor ? `Owner password for ${resetFor.row.name}` : ""}
        description={
          resetFor?.result
            ? "Give this to the owner privately. It isn't shown again."
            : "Creates a new temporary password for the owner and signs them out everywhere. Use this when an owner is locked out."
        }
        footer={
          resetFor?.result ? (
            <Button onClick={() => setResetFor(null)}>Done</Button>
          ) : (
            <>
              <Button variant="text" onClick={() => setResetFor(null)} disabled={busy}>Cancel</Button>
              <Button
                disabled={busy}
                onClick={async () => {
                  if (!resetFor) return;
                  const r = await doRun({ action: "RESET_OWNER_PASSWORD", tenantId: resetFor.row.id });
                  if (r) setResetFor({ row: resetFor.row, result: { username: String(r.ownerUsername), password: String(r.temporaryPassword) } });
                }}
              >
                {busy ? "Working…" : "Create temporary password"}
              </Button>
            </>
          )
        }
      >
        {resetFor?.result && (
          <div className="space-y-2.5">
            <CopyLine label="Workspace ID" value={resetFor.row.slug} />
            <CopyLine label="Username" value={resetFor.result.username} />
            <CopyLine label="Temporary password" value={resetFor.result.password} />
          </div>
        )}
      </Dialog>

      {dialogError && !createOpen && (
        <div role="alert" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[70] rounded-xl px-4 py-3 text-sm bg-md-error-container text-md-on-error-container shadow-(--md-elevation-3) md-anim-snackbar">
          {dialogError}
          <button type="button" className="ml-3 underline text-xs" onClick={() => setDialogError("")}>Dismiss</button>
        </div>
      )}
    </>
  );
}

/** Lets the console surface a dialog error from `run`. */
export type { Action as WorkspaceAction };
