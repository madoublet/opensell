import type { AppDef, AppRecord } from "@opensell/data";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { formatValue } from "./format.ts";
import type { Selection } from "./selection.ts";

export function KanbanView(props: { app: AppDef; records: AppRecord[]; onOpen: (r: AppRecord) => void; selection?: Selection }) {
  const { app } = props;
  const sel = props.selection;
  if (app.view.type !== "kanban") return null;
  const view = app.view;
  const group = app.fields.find((f) => f.slug === view.groupBy);
  const subtitle = app.fields.find((f) => f.slug === view.subtitleField);
  const columns = [...(group?.options ?? [])];
  if (props.records.some((r) => r.values[view.groupBy] == null)) columns.push("");

  return (
    <div className="grid grid-flow-col auto-cols-[minmax(220px,1fr)] gap-3 overflow-x-auto pb-2">
      {columns.map((col) => {
        const items = props.records.filter((r) => (r.values[view.groupBy] ?? "") === col);
        return (
          <section key={col} className="flex min-h-32 flex-col gap-2 rounded-xl bg-muted/60 p-2.5">
            <h3 className="flex items-center justify-between px-1 pt-0.5 text-sm font-medium">
              {col || "No status"}
              <Badge variant="secondary" className="bg-background">
                {items.length}
              </Badge>
            </h3>
            {items.map((r) => (
              <div key={r.id} className="group relative">
                <button
                  className={cn(
                    "flex w-full flex-col gap-0.5 rounded-lg border bg-card px-3 py-2.5 pr-9 text-left shadow-xs transition-colors hover:border-foreground/20",
                    sel?.has(r.id) && "border-foreground ring-1 ring-foreground",
                  )}
                  onClick={() => props.onOpen(r)}
                >
                  <span className="truncate text-sm font-medium">{String(r.values[view.titleField] ?? "Untitled")}</span>
                  {subtitle && <span className="truncate text-xs text-muted-foreground">{formatValue(subtitle, r.values[subtitle.slug])}</span>}
                </button>
                {sel && (
                  <Checkbox
                    aria-label="Select"
                    className={cn(
                      "absolute top-3 right-3 bg-background opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100",
                      (sel.size > 0 || sel.has(r.id)) && "opacity-100",
                    )}
                    checked={sel.has(r.id)}
                    onCheckedChange={() => sel.toggle(r.id)}
                  />
                )}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
