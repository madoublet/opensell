import type { ReactNode } from "react";
import type { AppDef, AppRecord } from "@opensell/data";
import { StatCard, StatGrid } from "@/components/layout/StatCard";
import { formatValue, localDate, localDateOf } from "./format.ts";

/** The app's totals: `lead` first (how many records, where they show), then its tiles (left out when `tiles` is false, e.g. viewing archived records). */
export function Tiles({ app, records, lead, tiles = true }: { app: AppDef; records: AppRecord[]; lead: { label: string; value: string; note?: ReactNode }; tiles?: boolean }) {
  const dateSlug = app.view.type === "calendar" ? app.view.dateField : null;
  const dateField = app.fields.find((f) => f.slug === dateSlug);
  const today = localDate(new Date());

  return (
    <StatGrid>
      <StatCard label={lead.label} value={lead.value} note={lead.note} />
      {(tiles ? app.tiles : []).map((tile, i) => {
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
        return <StatCard key={i} label={tile.label} value={value} note={tile.today ? "today" : undefined} />;
      })}
    </StatGrid>
  );
}
