import { useState } from "react";
import type { AppDef, AppRecord } from "@storerig/data";
import { useFetch } from "../panes/useFetch.ts";
import { Icon } from "../icons.tsx";
import { CalendarView } from "./CalendarView.tsx";
import { KanbanView } from "./KanbanView.tsx";
import { RecordForm } from "./RecordForm.tsx";
import { TableView } from "./TableView.tsx";
import { Tiles } from "./Tiles.tsx";

/** Renders any custom app from its definition. */
export function AppView(props: { slug: string; version: number; onChange: () => void }) {
  const [local, setLocal] = useState(0);
  const { data, error } = useFetch<{ app: AppDef; records: AppRecord[] }>(`/api/apps/${props.slug}`, [props.version, local]);
  const [editing, setEditing] = useState<AppRecord | null | undefined>(undefined); // undefined = closed, null = new

  if (error) return <p className="notice">{error}</p>;
  if (!data) return null;
  const { app, records } = data;
  const viewProps = { app, records, onOpen: (r: AppRecord) => setEditing(r) };

  return (
    <>
      <header className="view-header">
        <div>
          <h1>{app.label}</h1>
          <p className="muted">
            {records.length} {records.length === 1 ? app.labelSingular : app.label.toLowerCase()}
          </p>
        </div>
        <button className="primary" onClick={() => setEditing(null)}>
          <Icon name="plus" size={16} /> Add {app.labelSingular}
        </button>
      </header>

      <Tiles app={app} records={records} />

      {app.view.type === "calendar" ? (
        <CalendarView {...viewProps} />
      ) : records.length === 0 ? (
        <div className="card empty">
          <h3>No {app.label.toLowerCase()} yet</h3>
          <p>Add one here, or ask the assistant to add them for you.</p>
        </div>
      ) : app.view.type === "kanban" ? (
        <KanbanView {...viewProps} />
      ) : (
        <TableView {...viewProps} />
      )}

      {editing !== undefined && (
        <RecordForm
          key={editing?.id ?? "new"}
          app={app}
          record={editing}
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
