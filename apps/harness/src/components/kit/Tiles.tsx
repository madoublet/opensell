import type { AppDef, AppRecord } from "@opensell/data";
import { formatValue, localDate, localDateOf } from "./format.ts";

export function Tiles({ app, records }: { app: AppDef; records: AppRecord[] }) {
  if (app.tiles.length === 0) return null;
  const dateSlug = app.view.type === "calendar" ? app.view.dateField : null;
  const dateField = app.fields.find((f) => f.slug === dateSlug);
  const today = localDate(new Date());

  return (
    <div className="tiles">
      {app.tiles.map((tile, i) => {
        let rows = records;
        if (tile.today && dateField) rows = rows.filter((r) => localDateOf(dateField, r.values[dateField.slug]) === today);
        if (tile.where) {
          const { field, equals } = tile.where;
          // A blank yes/no field means "no".
          const blank = app.fields.find((f) => f.slug === field)?.type === "boolean" ? false : null;
          rows = rows.filter((r) => (r.values[field] ?? blank) === equals);
        }

        let value: string;
        if (tile.kind === "count") value = String(rows.length);
        else {
          const field = app.fields.find((f) => f.slug === tile.field);
          const sum = rows.reduce((n, r) => n + Number(r.values[tile.field!] ?? 0), 0);
          value = formatValue(field, sum) || "0";
        }
        return (
          <div key={i} className={`tile${i === 0 ? " accent" : ""}`}>
            <span className="tile-label">{tile.label}</span>
            <span className="tile-value">{value}</span>
            {tile.today && <span className="tile-sub">today</span>}
          </div>
        );
      })}
    </div>
  );
}
