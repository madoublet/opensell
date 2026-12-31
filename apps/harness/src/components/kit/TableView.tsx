import type { AppDef, AppRecord } from "@opensell/data";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatValue, isNumeric } from "./format.ts";
import type { Selection } from "./selection.ts";

export function TableView(props: { app: AppDef; records: AppRecord[]; onOpen: (r: AppRecord) => void; selection?: Selection }) {
  const { app } = props;
  const sel = props.selection;
  const allSelected = Boolean(sel && props.records.length > 0 && props.records.every((r) => sel.has(r.id)));
  const keys = app.view.type === "table" && app.view.columns?.length ? app.view.columns : app.fields.map((f) => f.slug);
  const fields = keys.map((k) => app.fields.find((f) => f.slug === k)).filter((f) => f !== undefined);

  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {sel && (
              <TableHead className="w-10 pl-4">
                <Checkbox aria-label="Select all" checked={allSelected} onCheckedChange={() => sel.set(allSelected ? [] : props.records.map((r) => r.id))} />
              </TableHead>
            )}
            {fields.map((f, i) => (
              <TableHead key={f.slug} className={cn(isNumeric(f) && "text-right", !sel && i === 0 && "pl-4")}>
                {f.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.records.map((r) => (
            <TableRow
              key={r.id}
              data-state={sel?.has(r.id) ? "selected" : undefined}
              className="cursor-pointer"
              onClick={() => props.onOpen(r)}
              tabIndex={0}
              onKeyDown={(e) => e.key === "Enter" && props.onOpen(r)}
            >
              {sel && (
                <TableCell className="pl-4" onClick={(e) => e.stopPropagation()}>
                  <Checkbox aria-label="Select" checked={sel.has(r.id)} onCheckedChange={() => sel.toggle(r.id)} />
                </TableCell>
              )}
              {fields.map((f, i) => (
                <TableCell key={f.slug} className={cn("py-3", isNumeric(f) && "text-right tabular-nums", i === 0 && "font-medium", !sel && i === 0 && "pl-4")}>
                  {formatValue(f, r.values[f.slug])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
