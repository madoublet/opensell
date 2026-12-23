import { useEffect, useState } from "react";
import type { AppDef, AppRecord } from "@opensell/data";
import { useFetch } from "../panes/useFetch.ts";
import { Icon } from "../icons.tsx";
import { CalendarView } from "./CalendarView.tsx";
import { KanbanView } from "./KanbanView.tsx";
import { RecordForm } from "./RecordForm.tsx";
import { TableView } from "./TableView.tsx";
import { Tiles } from "./Tiles.tsx";
import { useSelection } from "./selection.ts";
import { api } from "../../lib/client.ts";

/** Renders any custom app from its definition. */
export function AppView(props: { slug: string; version: number; onChange: () => void }) {
  const [local, setLocal] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const { data, error } = useFetch<{ app: AppDef; records: AppRecord[]; archivedCount: number; canAddCustomers: boolean }>(
    `/api/apps/${props.slug}${showArchived ? "?archived=1" : ""}`,
    [props.version, local],
  );
  const [editing, setEditing] = useState<AppRecord | null | undefined>(undefined); // undefined = closed, null = new
  const selection = useSelection();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // Records also arrive without the assistant (website forms, collected every 15s), so keep the
  // open view current. Paused while a record is open for editing or the tab is hidden.
  useEffect(() => {
    if (editing !== undefined) return;
    const timer = setInterval(() => document.visibilityState === "visible" && setLocal((n) => n + 1), 15_000);
    return () => clearInterval(timer);
  }, [editing]);

  // Forget ticks for records that are no longer on screen (archived, restored, switched view).
  const visible = new Set(data?.records.map((r) => r.id) ?? []);
  const stale = selection.ids.filter((id) => !visible.has(id));
  useEffect(() => {
    if (data && stale.length) selection.set(selection.ids.filter((id) => visible.has(id)));
  }, [data, stale.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p className="notice">{error}</p>;
  if (!data) return null;
  const { app, records } = data;
  const viewProps = { app, records, onOpen: (r: AppRecord) => setEditing(r), selection };
  const noun = (n: number) => `${n} ${n === 1 ? app.labelSingular : app.label.toLowerCase()}`;

  async function bulk(action: "archive" | "restore" | "customers") {
    setBusy(true);
    setNote(null);
    try {
      const res = await api<{ changed?: number; added?: number; updated?: number; skipped?: number; failed?: unknown[] }>(`/api/apps/${app.slug}/records/bulk`, {
        method: "POST",
        body: JSON.stringify({ action, ids: selection.ids }),
      });
      if (action === "customers") {
        const parts = [`${res.added ?? 0} new`, `${res.updated ?? 0} already customers`];
        if (res.skipped) parts.push(`${res.skipped} without an email`);
        if (res.failed?.length) parts.push(`${res.failed.length} failed`);
        setNote(`Customers: ${parts.join(", ")}.`);
      } else {
        setNote(`${action === "archive" ? "Archived" : "Restored"} ${noun(res.changed ?? 0)}.`);
      }
      selection.set([]);
      setLocal((n) => n + 1);
      props.onChange();
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const selectable = app.view.type !== "calendar";

  return (
    <>
      <header className="view-header">
        <div>
          <h1>{app.label}</h1>
          <p className="muted">
            {noun(records.length)}
            {showArchived ? " archived" : ""}
          </p>
        </div>
        {!showArchived && (
          <button className="primary" onClick={() => setEditing(null)}>
            <Icon name="plus" size={16} /> Add {app.labelSingular}
          </button>
        )}
      </header>

      {!showArchived && <Tiles app={app} records={records} />}

      {(selectable || data.archivedCount > 0) && (
        <div className="app-toolbar">
          {(data.archivedCount > 0 || showArchived) && (
            <div className="segmented" role="tablist">
              <button type="button" role="tab" aria-selected={!showArchived} className={!showArchived ? "is-on" : ""} onClick={() => setShowArchived(false)}>
                Active
              </button>
              <button type="button" role="tab" aria-selected={showArchived} className={showArchived ? "is-on" : ""} onClick={() => setShowArchived(true)}>
                Archived {data.archivedCount}
              </button>
            </div>
          )}
          <span className="app-toolbar__spacer" />
          {note && <span className="app-toolbar__note">{note}</span>}
          {selectable && records.length > 0 && (
            <button type="button" className="link-button small" onClick={() => selection.set(selection.size === records.length ? [] : records.map((r) => r.id))}>
              {selection.size === records.length ? "Clear selection" : "Select all"}
            </button>
          )}
        </div>
      )}

      {app.view.type === "calendar" ? (
        <CalendarView {...viewProps} />
      ) : records.length === 0 ? (
        <div className="card empty">
          <h3>{showArchived ? `No archived ${app.label.toLowerCase()}` : `No ${app.label.toLowerCase()} yet`}</h3>
          <p>{showArchived ? "Archived records show up here, and can be restored." : "Add one here, or ask the assistant to add them for you."}</p>
        </div>
      ) : app.view.type === "kanban" ? (
        <KanbanView {...viewProps} />
      ) : (
        <TableView {...viewProps} />
      )}

      {selection.size > 0 && (
        <div className="bulk-bar" role="toolbar" aria-label="Bulk actions">
          <strong>{selection.size} selected</strong>
          {showArchived ? (
            <button type="button" className="primary" disabled={busy} onClick={() => bulk("restore")}>
              Restore
            </button>
          ) : (
            <>
              <button type="button" className="primary" disabled={busy} onClick={() => bulk("archive")}>
                Archive
              </button>
              {data.canAddCustomers && (
                <button type="button" className="primary" disabled={busy} onClick={() => bulk("customers")}>
                  Add to customers
                </button>
              )}
            </>
          )}
          <button type="button" className="link-button small" onClick={() => selection.set([])}>
            Cancel
          </button>
        </div>
      )}

      {editing !== undefined && (
        <RecordForm
          key={editing?.id ?? "new"}
          app={app}
          record={editing}
          canAddCustomers={data.canAddCustomers}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            setLocal((n) => n + 1);
            props.onChange();
          }}
        />
      )}
    </>
  );
}
