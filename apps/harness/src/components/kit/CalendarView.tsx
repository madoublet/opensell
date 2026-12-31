import { useState } from "react";
import type { AppDef, AppRecord } from "@opensell/data";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { formatValue, localDate, localDateOf } from "./format.ts";

const HOUR_PX = 64;

/** Day view; one column per groupBy option (e.g. per stylist), like a salon book. */
export function CalendarView(props: { app: AppDef; records: AppRecord[]; onOpen: (r: AppRecord) => void }) {
  const [day, setDay] = useState(() => new Date());
  const { app } = props;
  if (app.view.type !== "calendar") return null;
  const view = app.view;

  const dayKey = localDate(day);
  const dateField = app.fields.find((f) => f.slug === view.dateField);
  const todays = props.records.filter((r) => localDateOf(dateField, r.values[view.dateField]) === dayKey);
  const group = view.groupBy ? app.fields.find((f) => f.slug === view.groupBy) : undefined;
  const columns: (string | null)[] = group?.options ? [...group.options] : [null];
  if (group && todays.some((r) => r.values[group.slug] == null)) columns.push("");
  const subtitle = app.fields.find((f) => f.slug === view.subtitleField);

  const timeOf = (r: AppRecord) => {
    const d = new Date(String(r.values[view.dateField]));
    return d.getHours() + d.getMinutes() / 60;
  };
  const minutesOf = (r: AppRecord) => Number((view.durationField && r.values[view.durationField]) || 60);
  const starts = todays.map(timeOf);
  const ends = todays.map((r, i) => starts[i]! + minutesOf(r) / 60);
  const first = Math.min(9, ...starts.map(Math.floor));
  const last = Math.max(17, ...ends.map(Math.ceil));
  const hours = Array.from({ length: last - first }, (_, i) => first + i);

  const shift = (days: number) => setDay((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <ButtonGroup>
            <Button variant="outline" size="icon-sm" aria-label="Previous day" onClick={() => shift(-1)}>
              <ChevronLeftIcon />
            </Button>
            <Button variant="outline" size="icon-sm" aria-label="Next day" onClick={() => shift(1)}>
              <ChevronRightIcon />
            </Button>
          </ButtonGroup>
          <strong className="text-sm font-semibold">{day.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</strong>
        </div>
        {dayKey !== localDate(new Date()) && (
          <Button variant="outline" size="sm" onClick={() => setDay(new Date())}>
            Today
          </Button>
        )}
      </div>
      <div className="grid overflow-x-auto" style={{ gridTemplateColumns: `52px repeat(${columns.length}, minmax(140px, 1fr))` }}>
        <div className="border-b" />
        {columns.map((c) => (
          <div key={c ?? "all"} className="border-b border-l px-3 py-2 text-xs font-medium text-muted-foreground">
            {c === null ? "" : c || "Unassigned"}
          </div>
        ))}
        <div className="relative" style={{ height: hours.length * HOUR_PX }}>
          {hours.map((h) => (
            <span key={h} className="absolute right-2 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums" style={{ top: (h - first) * HOUR_PX }}>
              {((h + 11) % 12) + 1}
              {h < 12 ? "am" : "pm"}
            </span>
          ))}
        </div>
        {columns.map((c) => (
          <div key={c ?? "all"} className="relative border-l" style={{ height: hours.length * HOUR_PX }}>
            {hours.map((h) => (
              <div key={h} className="absolute inset-x-0 border-t border-dashed border-border/70" style={{ top: (h - first) * HOUR_PX }} />
            ))}
            {todays
              .filter((r) => c === null || (r.values[group!.slug] ?? "") === c)
              .map((r) => (
                <button
                  key={r.id}
                  className="absolute inset-x-1.5 flex flex-col overflow-hidden rounded-md bg-primary px-2 py-1 text-left text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
                  style={{ top: (timeOf(r) - first) * HOUR_PX + 2, height: Math.max((minutesOf(r) / 60) * HOUR_PX - 4, 28) }}
                  onClick={() => props.onOpen(r)}
                >
                  <strong className="truncate text-xs font-semibold">{String(r.values[view.titleField] ?? "Untitled")}</strong>
                  {subtitle && <span className="truncate text-[11px] opacity-75">{formatValue(subtitle, r.values[subtitle.slug])}</span>}
                </button>
              ))}
          </div>
        ))}
      </div>
      {todays.length === 0 && <p className="border-t px-4 py-3 text-sm text-muted-foreground">Nothing booked this day.</p>}
    </div>
  );
}
