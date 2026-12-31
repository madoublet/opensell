import { useEffect, useState } from "react";
import { Redo2Icon, Undo2Icon } from "lucide-react";
import { api } from "../../lib/client.ts";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Checkpoint {
  id: string;
  createdAt: string;
  label: string;
  source: string;
  changes: { kind: string; label: string }[];
  external: { tool: string; label: string }[];
  undoes: string | null;
  undoneBy: string | null;
  legacy: boolean;
}

const sourceLabel: Record<string, string> = { agent: "Assistant", settings: "Settings", undo: "Undo" };

function when(iso: string) {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return today ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

/** Every change to the site, newest first, each one undoable. */
export function HistoryView({ version, onChange }: { version: number; onChange: () => void }) {
  const [data, setData] = useState<{ available: boolean; checkpoints: Checkpoint[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    api<typeof data & object>("/api/history").then(setData).catch((e) => setError(String(e)));
  }, [version, tick]);

  async function undo(cp: Checkpoint) {
    const what = cp.changes.map((c) => c.label.toLowerCase()).join(", ");
    if (!confirm(`Put back ${what || "this change"} as it was before "${cp.label}"?`)) return;
    setBusy(cp.id);
    setError(null);
    try {
      await api(`/api/history/${cp.id}/undo`, { method: "POST" });
      setTick((t) => t + 1);
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title="History" />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {data && !data.available && <EmptyState title="History isn't available here">It covers the site Open Sell runs. This Open Sell is connected to an existing site.</EmptyState>}
      {data?.available && data.checkpoints.length === 0 && (
        <EmptyState title="No changes yet">When the assistant or Settings changes your site, it shows up here, ready to undo.</EmptyState>
      )}
      {data && data.checkpoints.length > 0 && (
        <ol className="relative max-w-3xl space-y-0 before:absolute before:top-3 before:bottom-3 before:left-[7px] before:w-px before:bg-border">
          {data.checkpoints.map((cp) => (
            <li key={cp.id} className={cn("relative grid grid-cols-[16px_minmax(0,1fr)_auto] items-start gap-4 py-3", cp.undoneBy && "opacity-50")}>
              <span
                aria-hidden="true"
                className={cn("relative z-10 mt-1 size-[15px] rounded-full border-[3px] border-background ring-1 ring-border", cp.source === "undo" ? "bg-muted-foreground" : cp.source === "settings" ? "bg-background" : "bg-primary")}
              />
              <div className="min-w-0 space-y-1.5">
                <div>
                  <p className="line-clamp-2 text-sm font-medium">{cp.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {sourceLabel[cp.source] ?? cp.source} · {when(cp.createdAt)}
                  </p>
                </div>
                {cp.changes.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {cp.changes.map((c, i) => (
                      <Badge key={i} variant="secondary">
                        {c.label}
                      </Badge>
                    ))}
                  </div>
                )}
                {cp.external.length > 0 && <p className="text-xs text-amber-700">Not undoable here: {cp.external.map((e) => e.label.toLowerCase()).join(", ")}</p>}
              </div>
              <div>
                {cp.undoneBy ? (
                  <Badge variant="outline">Undone</Badge>
                ) : cp.legacy ? (
                  <span className="text-xs text-muted-foreground">Previous website</span>
                ) : cp.changes.length > 0 ? (
                  <Button variant="outline" size="sm" onClick={() => undo(cp)} disabled={busy !== null}>
                    {cp.source === "undo" ? <Redo2Icon /> : <Undo2Icon />}
                    {busy === cp.id ? "Undoing…" : cp.source === "undo" ? "Redo" : "Undo"}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
