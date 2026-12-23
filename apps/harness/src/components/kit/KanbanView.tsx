import type { AppDef, AppRecord } from "@opensell/data";
import { formatValue } from "./format.ts";
import type { Selection } from "./selection.ts";

export function KanbanView(props: { app: AppDef; records: AppRecord[]; onOpen: (r: AppRecord) => void; selection?: Selection }) {
  const sel = props.selection;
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
              <div key={r.id} className={`kanban-card${sel?.has(r.id) ? " is-selected" : ""}${sel?.size ? " is-selecting" : ""}`}>
                <button className="event" onClick={() => props.onOpen(r)}>
                  <strong>{String(r.values[view.titleField] ?? "Untitled")}</strong>
                  {subtitle && <span>{formatValue(subtitle, r.values[subtitle.slug])}</span>}
                </button>
                {sel && <input type="checkbox" className="kanban-card__check" aria-label="Select" checked={sel.has(r.id)} onChange={() => sel.toggle(r.id)} />}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
