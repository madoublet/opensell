import type { AppDef, AppRecord } from "@opensell/data";
import { formatValue, isNumeric } from "./format.ts";
import type { Selection } from "./selection.ts";

export function TableView(props: { app: AppDef; records: AppRecord[]; onOpen: (r: AppRecord) => void; selection?: Selection }) {
  const sel = props.selection;
  const allSelected = sel && props.records.length > 0 && props.records.every((r) => sel.has(r.id));
  const { app } = props;
  const keys = app.view.type === "table" && app.view.columns?.length ? app.view.columns : app.fields.map((f) => f.slug);
  const fields = keys.map((k) => app.fields.find((f) => f.slug === k)).filter((f) => f !== undefined);

  return (
    <div className="card table-wrap">
      <table className="table">
        <thead>
          <tr>
            {sel && (
              <th className="select-col">
                <input
                  type="checkbox"
                  aria-label="Select all"
                  checked={Boolean(allSelected)}
                  onChange={() => sel.set(allSelected ? [] : props.records.map((r) => r.id))}
                />
              </th>
            )}
            {fields.map((f) => (
              <th key={f.slug} className={isNumeric(f) ? "num" : undefined}>
                {f.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.records.map((r) => (
            <tr key={r.id} className={sel?.has(r.id) ? "is-selected" : undefined} onClick={() => props.onOpen(r)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && props.onOpen(r)}>
              {sel && (
                <td className="select-col" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" aria-label="Select" checked={sel.has(r.id)} onChange={() => sel.toggle(r.id)} />
                </td>
              )}
              {fields.map((f) => (
                <td key={f.slug} className={isNumeric(f) ? "num" : undefined}>
                  {formatValue(f, r.values[f.slug])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
