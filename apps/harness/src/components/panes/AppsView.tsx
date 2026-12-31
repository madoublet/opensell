import { useState } from "react";
import type { Consent } from "@opensell/mcp-apps";
import { AlertTriangleIcon, BadgeCheckIcon, BlocksIcon, PlusIcon, ShieldAlertIcon } from "lucide-react";
import type { AppSummary } from "../../pages/api/mcp-apps/_shared.ts";
import { api } from "../../lib/client.ts";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Section } from "./Menu.tsx";
import { useFetch } from "./useFetch.ts";

const slotLabels: Record<string, string> = { "product.below-details": "product pages", "page.section": "any page, as a section" };

export function AppIcon({ app, size = "size-10" }: { app: { name: string; icon: string | null }; size?: string }) {
  return app.icon ? (
    <img src={app.icon} alt="" className={`${size} shrink-0 rounded-lg border bg-white object-contain`} referrerPolicy="no-referrer" />
  ) : (
    <div className={`${size} grid shrink-0 place-items-center rounded-lg border bg-muted text-muted-foreground`}>
      <BlocksIcon className="size-4" />
    </div>
  );
}

export function StatusBadge({ status }: { status: AppSummary["status"] }) {
  if (status === "active") return <Badge variant="secondary">On</Badge>;
  if (status === "off") return <Badge variant="outline">Off</Badge>;
  return (
    <Badge variant="outline" className="text-amber-700">
      Needs attention
    </Badge>
  );
}

/**
 * Third-party apps: MCP servers their publishers host. Installing one shows exactly what it asks
 * for; Open Sell pins that approval and checks every call against it (docs/apps.md).
 */
export function AppsView({ version, onNavigate, onChange }: { version: number; onNavigate: (s: Section) => void; onChange: () => void }) {
  const [tick, setTick] = useState(0);
  const { data, error } = useFetch<{ apps: AppSummary[]; allowLocal: boolean }>("/api/mcp-apps", [version, tick]);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <PageHeader
        title="Apps"
        actions={
          <Button variant="outline" onClick={() => setAdding(true)}>
            <PlusIcon /> Add app
          </Button>
        }
      />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {data && data.apps.length === 0 && (
        <EmptyState title="No apps yet">
          Paste an app's address to see what it does and what it asks for before you install it. Apps can only reach your store through Open Sell, and only for what you approve.
        </EmptyState>
      )}
      {data && data.apps.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
          {data.apps.map((a) => (
            <button key={a.id} type="button" className="text-left" onClick={() => onNavigate(`mcp:${a.id}`)}>
              <Card className="h-full py-5 transition hover:border-foreground/30">
                <CardContent className="flex gap-4 px-5">
                  <AppIcon app={a} />
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-sm font-semibold">{a.name}</h3>
                      <StatusBadge status={a.status} />
                    </div>
                    <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{a.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {a.publisher.name}
                      {a.verified ? " · Verified" : " · Unverified"}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </button>
          ))}
        </div>
      )}
      <AddAppDialog
        open={adding}
        allowLocal={data?.allowLocal ?? false}
        onClose={() => setAdding(false)}
        onInstalled={(id) => {
          setAdding(false);
          setTick((t) => t + 1);
          onChange();
          onNavigate(`mcp:${id}`);
        }}
      />
    </>
  );
}

function AddAppDialog({ open, allowLocal, onClose, onInstalled }: { open: boolean; allowLocal: boolean; onClose: () => void; onInstalled: (id: string) => void }) {
  const [url, setUrl] = useState("");
  const [consent, setConsent] = useState<Consent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setUrl("");
    setConsent(null);
    setError(null);
  }

  async function review(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setConsent((await api<{ consent: Consent }>("/api/mcp-apps", { method: "POST", body: JSON.stringify({ url }) })).consent);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function install() {
    if (!consent) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ app: AppSummary }>("/api/mcp-apps/install", { method: "POST", body: JSON.stringify({ url: consent.manifestUrl, manifestHash: consent.manifestHash }) });
      reset();
      onInstalled(r.app.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {!consent ? (
          <form onSubmit={review} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Add an app</DialogTitle>
              <DialogDescription>Paste the address the app's publisher gave you. You'll see what it asks for before anything is installed.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="app-url">App address</Label>
              <Input id="app-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/opensell/manifest.json" autoFocus />
              {allowLocal && <p className="text-xs text-muted-foreground">Local development is on: apps on this computer (http://localhost) are allowed.</p>}
              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
            <DialogFooter>
              <Button type="submit" disabled={busy || !url.trim()}>
                {busy ? "Checking…" : "Review"}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <ConsentView consent={consent} busy={busy} error={error} onBack={() => setConsent(null)} onApprove={install} approveLabel="Install" />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What an app asks for, in plain words. Used for installs and for approving updates. */
export function ConsentView({ consent, busy, error, onBack, onApprove, approveLabel }: { consent: Consent; busy: boolean; error: string | null; onBack?: () => void; onApprove: () => void; approveLabel: string }) {
  const m = consent.manifest;
  const assistantTools = consent.tools.filter((t) => t.forAssistant);
  return (
    <div className="space-y-5">
      <DialogHeader>
        <div className="flex items-center gap-3">
          <AppIcon app={{ name: m.name, icon: m.icon ?? null }} />
          <div className="min-w-0">
            <DialogTitle>{m.name}</DialogTitle>
            <DialogDescription className="flex items-center gap-1">
              {consent.verified ? <BadgeCheckIcon className="size-3.5 text-emerald-600" /> : null}
              {m.publisher.name} · version {m.version}
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>
      <p className="text-sm text-muted-foreground">{m.description}</p>
      {consent.warnings.map((w) => (
        <Alert key={w}>
          <AlertTriangleIcon />
          <AlertDescription>{w}</AlertDescription>
        </Alert>
      ))}
      {consent.update && consent.update.widened.length > 0 && (
        <Section title="What's new in this version">
          {consent.update.widened.map((w) => (
            <li key={w}>It {w}</li>
          ))}
        </Section>
      )}
      <Section title="It will be able to">
        {consent.scopes.map((s) => (
          <li key={s.id} className="space-y-0.5">
            <span className="flex items-center gap-1.5 font-medium">
              {s.sensitive && <ShieldAlertIcon className="size-3.5 shrink-0 text-amber-600" aria-label="Sensitive" />}
              {s.label}
            </span>
            {s.reason && <span className="block text-muted-foreground">{s.reason}</span>}
          </li>
        ))}
        {consent.scopes.length === 0 && <li className="text-muted-foreground">Nothing in your store. It only adds its own features.</li>}
      </Section>
      {assistantTools.length > 0 && (
        <Section title="Your assistant can use it to">
          {assistantTools.map((t) => (
            <li key={t.name}>
              {t.description}
              {t.destructive && <span className="text-muted-foreground"> (asks you first, every time)</span>}
              {t.context.length > 0 && <span className="block text-xs text-muted-foreground">Sends: {t.context.join("; ")}</span>}
            </li>
          ))}
        </Section>
      )}
      {(m.islands.length > 0 || m.screens.length > 0) && (
        <Section title="It adds">
          {m.islands.map((i) => (
            <li key={i.id}>
              {i.label} on your website ({i.slots.map((s) => slotLabels[s] ?? s).join(" or ")}), only where you put it
            </li>
          ))}
          {m.screens.map((s) => (
            <li key={s.id}>A "{s.label}" screen in Open Sell</li>
          ))}
        </Section>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        Data goes only to <strong className="font-medium text-foreground">{consent.dataHost}</strong>, and only when Open Sell calls the app. It can't run code on your website or reach your store
        directly. Read its{" "}
        <a href={m.publisher.privacyPolicy} target="_blank" rel="noreferrer" className="underline">
          privacy policy
        </a>
        .
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        {onBack && (
          <Button variant="outline" onClick={onBack} disabled={busy}>
            Back
          </Button>
        )}
        <Button onClick={onApprove} disabled={busy}>
          {busy ? "Working…" : approveLabel}
        </Button>
      </DialogFooter>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">{title}</h4>
      <ul className="list-none space-y-2 p-0 text-sm">{children}</ul>
    </div>
  );
}
