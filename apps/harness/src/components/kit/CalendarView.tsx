import { useState } from "react";
import type { AppDef, AppRecord } from "@opensell/data";
import { Icon } from "../icons.tsx";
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
    <div className="card calendar">
      <div className="calendar-bar">
        <div className="calendar-nav">
          <button aria-label="Previous day" onClick={() => shift(-1)}>
            <Icon name="left" />
          </button>
          <button aria-label="Next day" onClick={() => shift(1)}>
            <Icon name="right" />
          </button>
          <strong>{day.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</strong>
        </div>
        {dayKey !== localDate(new Date()) && (
          <button className="link-button" onClick={() => setDay(new Date())}>
            Today
          </button>
        )}
      </div>
      <div className="calendar-grid" style={{ gridTemplateColumns: `48px repeat(${columns.length}, minmax(140px, 1fr))` }}>
        <div />
        {columns.map((c) => (
          <div key={c ?? "all"} className="calendar-col-head">
            {c === null ? "" : c || "Unassigned"}
          </div>
        ))}
        <div className="calendar-hours" style={{ height: hours.length * HOUR_PX }}>
          {hours.map((h) => (
            <span key={h} style={{ top: (h - first) * HOUR_PX }}>
              {((h + 11) % 12) + 1}
              {h < 12 ? "am" : "pm"}
            </span>
          ))}
        </div>
        {columns.map((c) => (
          <div key={c ?? "all"} className="calendar-col" style={{ height: hours.length * HOUR_PX }}>
            {hours.map((h) => (
              <div key={h} className="calendar-line" style={{ top: (h - first) * HOUR_PX }} />
            ))}
            {todays
              .filter((r) => c === null || (r.values[group!.slug] ?? "") === c)
              .map((r) => (
                <button
                  key={r.id}
                  className="event"
                  style={{ top: (timeOf(r) - first) * HOUR_PX + 2, height: Math.max((minutesOf(r) / 60) * HOUR_PX - 4, 28) }}
                  onClick={() => props.onOpen(r)}
                >
                  <strong>{String(r.values[view.titleField] ?? "Untitled")}</strong>
                  {subtitle && <span>{formatValue(subtitle, r.values[subtitle.slug])}</span>}
                </button>
              ))}
          </div>
        ))}
      </div>
      {todays.length === 0 && <p className="calendar-empty muted">Nothing booked this day.</p>}
    </div>
  );
}
