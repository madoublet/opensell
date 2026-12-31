import { useState } from "react";
import type { CallLogEntry } from "@opensell/mcp-apps";
import { ExternalLinkIcon, PowerIcon, RefreshCwIcon, ShieldAlertIcon, Trash2Icon } from "lucide-react";
import type { AppSummary } from "../../pages/api/mcp-apps/_shared.ts";
import { api } from "../../lib/client.ts";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AppIcon, StatusBadge } from "./AppsView.tsx";
import { AppScreen } from "./AppScreen.tsx";
import type { Section } from "./Menu.tsx";
import { useFetch } from "./useFetch.ts";

interface Detail {
  app: AppSummary;
  calls: CallLogEntry[];
  islands: { key: string; renderedAt: string | null; attemptedAt: string; error: string | null }[];
}

const originLabels: Record<string, string> = { assistant: "Assistant", screen: "Screen", island: "Website", system: "Open Sell" };
const slotHints: Record<string, string> = {
  "product.below-details": "On every product page: ask the assistant to add it to product pages.",
  "page.section": "As a section on any page: ask the assistant to add it to a page.",
};
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** One installed app: its status, what it may do, its screens, website content and every call made to it. */
export function McpAppView({ appId, screenId, version, onNavigate, onChange }: { appId: string; screenId?: string; version: number; onNavigate: (s: Section) => void; onChange: () => void }) {
  const [tick, setTick] = useState(0);
  const { data, error } = useFetch<Detail>(`/api/mcp-apps/${encodeURIComponent(appId)}`, [version, tick]);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const app = data?.app;

  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(label);
    setActionError(null);
    try {
      await action();
      setTick((t) => t + 1);
      onChange();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  const patch = (body: object) => api(`/api/mcp-apps/${encodeURIComponent(appId)}`, { method: "PATCH", body: JSON.stringify(body) });

  if (screenId && app) {
    const screen = app.screens.find((s) => s.id === screenId);
    return (
      <>
        <PageHeader title={screen?.label ?? "Screen"} leading={<AppIcon app={app} size="size-6" />} back={{ label: app.name, onClick: () => onNavigate(`mcp:${appId}`) }} />
        {app.status === "active" ? <AppScreen appId={appId} screenId={screenId} /> : <p className="text-sm text-muted-foreground">{app.name} is {app.status === "off" ? "turned off" : "paused"}.</p>}
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={app?.name ?? "App"}
        leading={app && <AppIcon app={app} size="size-6" />}
        back={{ label: "Apps", onClick: () => onNavigate("apps") }}
        actions={
          app && (
            <>
              {app.launch && (
                <Button variant="outline" disabled={busy !== null || app.status !== "active"} onClick={() => run("launch", async () => window.open((await api<{ url: string }>(`/api/mcp-apps/${encodeURIComponent(appId)}/launch`, { method: "POST" })).url, "_blank", "noopener"))}>
                  <ExternalLinkIcon /> Open site
                </Button>
              )}
              <Button variant="outline" disabled={busy !== null} onClick={() => run("check", () => api(`/api/mcp-apps/${encodeURIComponent(appId)}/check`, { method: "POST" }))}>
                <RefreshCwIcon /> {busy === "check" ? "Checking…" : "Check for updates"}
              </Button>
              <Button variant="outline" disabled={busy !== null} onClick={() => run("power", () => patch({ enabled: app.status === "off" }))}>
                <PowerIcon /> {app.status === "off" ? "Turn on" : "Turn off"}
              </Button>
              <Button variant="outline" size="icon" disabled={busy !== null} onClick={() => setConfirmRemove(true)} aria-label="Remove app" title="Remove app">
                <Trash2Icon />
              </Button>
            </>
          )
        }
      />
      {(error || actionError) && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error ?? actionError}</AlertDescription>
        </Alert>
      )}
      {app && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <StatusBadge status={app.status} />
            <span>
              {app.publisher.name} · version {app.version} · {app.verified ? "Verified publisher" : "Unverified"} · Sends data to {app.dataHost}
            </span>
          </div>

          {app.pending ? (
            <Alert>
              <ShieldAlertIcon />
              <AlertTitle>Version {app.pending.version} needs your approval</AlertTitle>
              <AlertDescription>
                <p>It's paused until you approve, because it wants to do more than you agreed to:</p>
                <ul className="my-2 list-disc pl-5">
                  {app.pending.widened.map((w) => (
                    <li key={w}>It {w}</li>
                  ))}
                </ul>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" disabled={busy !== null} onClick={() => run("approve", () => patch({ approveUpdate: app.pending!.manifestHash }))}>
                    {busy === "approve" ? "Approving…" : "Approve update"}
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
                    Remove instead
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          ) : (
            app.status === "paused" && (
              <Alert>
                <ShieldAlertIcon />
                <AlertTitle>Paused</AlertTitle>
                <AlertDescription>{app.statusReason ?? "This app needs attention."} Its website content keeps its last version, and the assistant can't use it.</AlertDescription>
              </Alert>
            )
          )}

          {app.screens.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {app.screens.map((s) => (
                <Button key={s.id} variant="outline" disabled={app.status !== "active"} onClick={() => onNavigate(`mcp:${appId}/${s.id}`)}>
                  Open {s.label}
                </Button>
              ))}
            </div>
          )}

          <div className="grid gap-4 @[900px]:grid-cols-2">
            <Card className="gap-0 py-0">
              <CardHeader className="border-b py-5">
                <CardTitle>What it can do</CardTitle>
                <CardDescription>What you approved. Open Sell checks every call against this.</CardDescription>
              </CardHeader>
              <CardContent className="divide-y px-6">
                {app.scopes.map((s) => (
                  <div key={s.id} className="py-3 text-sm">
                    <p className="flex items-center gap-1.5 font-medium">
                      {s.sensitive && <ShieldAlertIcon className="size-3.5 text-amber-600" aria-label="Sensitive" />}
                      {s.label}
                    </p>
                    {s.reason && <p className="text-muted-foreground">{s.reason}</p>}
                  </div>
                ))}
                {app.tools.map((t) => (
                  <div key={t.name} className="flex items-start justify-between gap-3 py-3 text-sm">
                    <p className="text-muted-foreground">{t.description}</p>
                    {t.destructive && (
                      <Badge variant="outline" className="shrink-0">
                        Asks first
                      </Badge>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>

            {app.islands.length > 0 && (
              <Card className="gap-0 py-0">
                <CardHeader className="border-b py-5">
                  <CardTitle>On your website</CardTitle>
                  <CardDescription>Content Open Sell draws in your theme when it publishes. Shoppers never contact the app.</CardDescription>
                </CardHeader>
                <CardContent className="divide-y px-6">
                  {app.islands.map((i) => {
                    const renders = data!.islands.filter((r) => r.key.startsWith(`${app.id}/${i.id}`));
                    const failed = renders.filter((r) => r.error);
                    return (
                      <div key={i.id} className="space-y-1 py-3 text-sm">
                        <p className="font-medium">{i.label}</p>
                        {i.slots.map((s) => (
                          <p key={s} className="text-muted-foreground">
                            {slotHints[s] ?? s}
                          </p>
                        ))}
                        <p className="text-xs text-muted-foreground">
                          {renders.length ? `Showing in ${renders.length} place${renders.length === 1 ? "" : "s"}` : "Not on your website yet"}
                          {i.refresh !== "publish" ? ` · refreshed ${i.refresh}` : ""}
                          {failed.length ? ` · ${failed.length} couldn't update: ${failed[0]!.error}` : ""}
                        </p>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            )}
          </div>

          <Card className="gap-0 py-0">
            <CardHeader className="border-b py-5">
              <CardTitle>Activity</CardTitle>
              <CardDescription>Every call Open Sell made to this app, including ones it refused. What was sent isn't stored.</CardDescription>
            </CardHeader>
            <CardContent className="px-0">
              {data!.calls.length === 0 ? (
                <p className="px-6 py-5 text-sm text-muted-foreground">No calls yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-6">When</TableHead>
                      <TableHead>From</TableHead>
                      <TableHead>Tool</TableHead>
                      <TableHead className="pr-6">Result</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data!.calls.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="pl-6 whitespace-nowrap text-muted-foreground">{when(c.createdAt)}</TableCell>
                        <TableCell>{originLabels[c.origin] ?? c.origin}</TableCell>
                        <TableCell className="font-mono text-xs">{c.tool}</TableCell>
                        <TableCell className="pr-6">
                          <span className={c.outcome === "ok" ? "" : c.outcome === "refused" ? "text-amber-700" : "text-destructive"}>
                            {c.outcome === "ok" ? `OK · ${c.ms} ms` : c.outcome === "refused" ? "Refused" : "Failed"}
                          </span>
                          {c.detail && <span className="block max-w-md truncate text-xs text-muted-foreground">{c.detail}</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {app?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Open Sell tells the app so it can delete its copy of your data, deletes the app's keys, and takes its content off your website. You can add it again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                run("remove", async () => {
                  await api(`/api/mcp-apps/${encodeURIComponent(appId)}`, { method: "DELETE" });
                  onNavigate("apps");
                })
              }
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
