import { useEffect, useState } from "react";
import { api } from "../../lib/client.ts";

interface Checkpoint {
  id: string;
  createdAt: string;
  label: string;
  source: string;
  changes: { kind: string; label: string }[];
  external: { tool: string; label: string }[];
  undoes: string | null;
  undoneBy: string | null;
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
      <header className="view-header">
        <div>
          <h1>History</h1>
          <p className="muted">Every change to your website, from the assistant or Settings. Undo any of them; undoing is recorded too, so you can redo.</p>
        </div>
      </header>
      {error && <p className="notice">{error}</p>}
      {data && !data.available && (
        <div className="card empty">
          <h3>History isn't available here</h3>
          <p>It covers the site Open Sell runs. This Open Sell is connected to an existing site.</p>
        </div>
      )}
      {data?.available && data.checkpoints.length === 0 && (
        <div className="card empty">
          <h3>No changes yet</h3>
          <p>When the assistant or Settings changes your site, it shows up here, ready to undo.</p>
        </div>
      )}
      {data && data.checkpoints.length > 0 && (
        <ol className="timeline">
          {data.checkpoints.map((cp) => (
            <li key={cp.id} className={`timeline__item${cp.undoneBy ? " is-undone" : ""}`}>
              <span className={`timeline__dot timeline__dot--${cp.source}`} aria-hidden="true" />
              <div className="timeline__body">
                <div className="timeline__top">
                  <span className="timeline__label">{cp.label}</span>
                  <span className="timeline__meta">
                    {sourceLabel[cp.source] ?? cp.source} · {when(cp.createdAt)}
                  </span>
                </div>
                {cp.changes.length > 0 && (
                  <ul className="timeline__changes">
                    {cp.changes.map((c, i) => (
                      <li key={i}>{c.label}</li>
                    ))}
                  </ul>
                )}
                {cp.external.length > 0 && <p className="timeline__external">Not undoable here: {cp.external.map((e) => e.label.toLowerCase()).join(", ")}</p>}
              </div>
              <div className="timeline__actions">
                {cp.undoneBy ? (
                  <span className="pill">Undone</span>
                ) : cp.changes.length > 0 ? (
                  <button className="primary" onClick={() => undo(cp)} disabled={busy !== null}>
                    {busy === cp.id ? "Undoing…" : cp.source === "undo" ? "Redo" : "Undo"}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
