import type { AppDef, AppRecord } from "@storerig/data";
import { formatValue } from "./format.ts";

export function KanbanView(props: { app: AppDef; records: AppRecord[]; onOpen: (r: AppRecord) => void }) {
  const { app } = props;
  if (app.view.type !== "kanban") return null;
  const view = app.view;
  const group = app.fields.find((f) => f.slug === view.groupBy);
  const subtitle = app.fields.find((f) => f.slug === view.subtitleField);
  const columns = [...(group?.options ?? [])];
  if (props.records.some((r) => r.values[view.groupBy] == null)) columns.push("");

  return (
    <div className="kanban">
      {columns.map((col) => {
        const items = props.records.filter((r) => (r.values[view.groupBy] ?? "") === col);
        return (
          <section key={col} className="kanban-col">
            <h3>
              {col || "No status"} <span className="muted">{items.length}</span>
            </h3>
            {items.map((r) => (
              <button key={r.id} className="event" onClick={() => props.onOpen(r)}>
                <strong>{String(r.values[view.titleField] ?? "Untitled")}</strong>
                {subtitle && <span>{formatValue(subtitle, r.values[subtitle.slug])}</span>}
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}
