import { useState } from "react";
import type { AppDef, AppRecord, FieldDef, RecordValue } from "@opensell/data";
import { api } from "../../lib/client.ts";
import { ArchiveIcon, ArchiveRestoreIcon, Trash2Icon, UserPlusIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { localDate, productNames } from "./format.ts";

type Draft = Record<string, string | boolean>;

/** Add/edit panel generated from an app's fields. `record` null means a new record. */
export function RecordForm(props: { app: AppDef; record: AppRecord | null; canAddCustomers?: boolean; onClose: () => void; onSaved: () => void }) {
  const { app, record } = props;
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(app.fields.map((f) => [f.slug, toInput(f, record?.values[f.slug])])));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const values: Record<string, RecordValue> = {};
    for (const f of app.fields) {
      const v = fromInput(f, draft[f.slug]!);
      if (record || v !== null) values[f.slug] = v;
    }
    try {
      const base = `/api/apps/${app.slug}/records`;
      await api(record ? `${base}/${record.id}` : base, { method: record ? "PATCH" : "POST", body: JSON.stringify(values) });
      props.onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  async function remove() {
    if (!record || !confirm(`Delete this ${app.labelSingular}?`)) return;
    setBusy(true);
    try {
      await api(`/api/apps/${app.slug}/records/${record.id}`, { method: "DELETE" });
      props.onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  /** Archive/restore or add to customers, through the same endpoint as the bulk actions. */
  async function act(action: "archive" | "restore" | "customers") {
    if (!record) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ failed?: { reason: string }[]; skipped?: number }>(`/api/apps/${app.slug}/records/bulk`, {
        method: "POST",
        body: JSON.stringify({ action, ids: [record.id] }),
      });
      if (res.failed?.[0]) throw new Error(res.failed[0].reason);
      if (res.skipped) throw new Error(`Add an email address to this ${app.labelSingular} first`);
      props.onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  const set = (key: string, value: string | boolean) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (o) return;
        setOpen(false);
        setTimeout(props.onClose, 200); // let the panel slide out
      }}
    >
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <form onSubmit={save} className="flex h-full flex-col">
          <SheetHeader className="border-b">
            <SheetTitle>{record ? `Edit ${app.labelSingular}` : `New ${app.labelSingular}`}</SheetTitle>
            {record && (record.customerId || record.archivedAt) ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {record.customerId && <Badge>In customers</Badge>}
                {record.archivedAt && <Badge variant="secondary">Archived {new Date(record.archivedAt).toLocaleDateString()}</Badge>}
              </div>
            ) : (
              <SheetDescription className="sr-only">{app.label}</SheetDescription>
            )}
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {app.fields.map((f) => (
              <Field key={f.slug} field={f} value={draft[f.slug]!} onChange={(v) => set(f.slug, v)} />
            ))}
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
          <SheetFooter className="flex-row items-center border-t">
            {record && (
              <ButtonGroup>
                <Button type="button" variant="outline" size="sm" onClick={() => act(record.archivedAt ? "restore" : "archive")} disabled={busy}>
                  {record.archivedAt ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                  {record.archivedAt ? "Restore" : "Archive"}
                </Button>
                {props.canAddCustomers && !record.customerId && (
                  <Button type="button" variant="outline" size="sm" onClick={() => act("customers")} disabled={busy}>
                    <UserPlusIcon /> Add to customers
                  </Button>
                )}
                <Button type="button" variant="outline" size="icon-sm" aria-label={`Delete this ${app.labelSingular}`} title="Delete" onClick={remove} disabled={busy}>
                  <Trash2Icon />
                </Button>
              </ButtonGroup>
            )}
            <Button type="submit" size="sm" className="ml-auto" disabled={busy}>
              {record ? "Save" : `Add ${app.labelSingular}`}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

const NONE = "__none__"; // shadcn's Select can't hold an empty value

function Field({ field: f, value, onChange }: { field: FieldDef; value: string | boolean; onChange: (v: string | boolean) => void }) {
  const id = `field-${f.slug}`;
  if (f.type === "boolean") {
    return (
      <div className="flex items-center gap-2">
        <Checkbox id={id} checked={value === true} onCheckedChange={(c) => onChange(c === true)} />
        <Label htmlFor={id} className="font-normal">
          {f.label}
        </Label>
      </div>
    );
  }
  const common = { id, required: f.required, value: String(value), onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  let control: React.ReactNode;
  switch (f.type) {
    case "text":
      control = <Textarea rows={3} {...common} />;
      break;
    case "select":
      control = (
        <Select value={String(value) || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)} required={f.required}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {!f.required && <SelectItem value={NONE}>—</SelectItem>}
            {f.required && !value && <SelectItem value={NONE} disabled>Choose…</SelectItem>}
            {f.options?.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
      break;
    case "integer":
      control = f.widget === "money" ? <Input type="number" step="0.01" min="0" inputMode="decimal" {...common} /> : <Input type="number" step="1" {...common} />;
      break;
    case "number":
      control = <Input type="number" step="any" {...common} />;
      break;
    case "datetime":
      control = <Input type={f.widget === "date" ? "date" : "datetime-local"} {...common} />;
      break;
    default: {
      if (f.widget === "product") {
        control = (
          <Select value={String(value) || NONE} onValueChange={(v) => onChange(v === NONE ? "" : v)} required={f.required}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE} disabled={f.required}>
                {f.required ? "Choose a product…" : "—"}
              </SelectItem>
              {[...productNames].map(([pid, name]) => (
                <SelectItem key={pid} value={pid}>
                  {name}
                </SelectItem>
              ))}
              {value && !productNames.has(String(value)) && <SelectItem value={String(value)}>{String(value)}</SelectItem>}
            </SelectContent>
          </Select>
        );
        break;
      }
      const type = f.widget === "email" ? "email" : f.widget === "phone" ? "tel" : f.widget === "url" ? "url" : "text";
      control = <Input type={type} {...common} />;
    }
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {f.label}
        {f.required && <span className="text-muted-foreground">*</span>}
      </Label>
      {control}
    </div>
  );
}

function toInput(f: FieldDef, v: RecordValue | undefined): string | boolean {
  if (f.type === "boolean") return v === true;
  if (v == null) return "";
  if (f.widget === "money") return (Number(v) / 100).toFixed(2);
  if (f.type === "datetime" && f.widget !== "date") {
    // Stored as UTC; <input type="datetime-local"> wants local YYYY-MM-DDTHH:mm.
    const d = new Date(String(v));
    return `${localDate(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  return String(v);
}

function fromInput(f: FieldDef, v: string | boolean): RecordValue {
  if (f.type === "boolean") return v === true;
  if (v === "") return null;
  if (f.widget === "money") return Math.round(Number(v) * 100);
  if (f.type === "number" || f.type === "integer") return Number(v);
  if (f.type === "datetime" && f.widget !== "date") return new Date(String(v)).toISOString(); // parsed as local time
  return String(v);
}
