import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One headline number in a StatGrid: label, value and a short note. `change` (a fraction, e.g.
 * 0.12) shows the change against the previous period as an arrow and text.
 */
export function StatCard(props: { label: ReactNode; value: ReactNode; note?: ReactNode; change?: number | null; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 border-l px-5 py-0.5 first:border-l-0 @max-xl:odd:border-l-0", props.className)}>
      <span className="text-sm text-muted-foreground">{props.label}</span>
      <span className="truncate text-xl leading-snug font-semibold tabular-nums">{props.value}</span>
      {(props.note || props.change != null) && (
        <span className="truncate text-xs text-muted-foreground">
          {props.change != null && Number.isFinite(props.change) && (
            <span className={cn("mr-1.5 font-medium", props.change >= 0 ? "text-brand-text" : "text-foreground")}>
              {props.change >= 0 ? "▲" : "▼"} {Math.abs(Math.round(props.change * 100))}%
            </span>
          )}
          {props.note}
        </span>
      )}
    </div>
  );
}

/** Headline numbers as one card split into cells by thin dividers; two across on narrow screens. */
export function StatGrid(props: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("mb-6 grid auto-cols-fr grid-flow-col gap-y-4 rounded-xl border bg-card py-3.5 shadow-xs @max-xl:grid-flow-row @max-xl:grid-cols-2", props.className)}>
      {props.children}
    </div>
  );
}
