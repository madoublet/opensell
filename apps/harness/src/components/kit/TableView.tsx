import type { AppDef, AppRecord } from "@storerig/data";
import { formatValue, isNumeric } from "./format.ts";

export function TableView(props: { app: AppDef; records: AppRecord[]; onOpen: (r: AppRecord) => void }) {
  const { app } = props;
  const keys = app.view.type === "table" && app.view.columns?.length ? app.view.columns : app.fields.map((f) => f.slug);
  const fields = keys.map((k) => app.fields.find((f) => f.slug === k)).filter((f) => f !== undefined);

  return (
    <div className="card table-wrap">
      <table className="table">
        <thead>
          <tr>
            {fields.map((f) => (
              <th key={f.slug} className={isNumeric(f) ? "num" : undefined}>
                {f.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.records.map((r) => (
            <tr key={r.id} onClick={() => props.onOpen(r)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && props.onOpen(r)}>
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
