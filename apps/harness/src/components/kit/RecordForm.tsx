import { useEffect, useRef, useState } from "react";
import type { AppDef, AppRecord, FieldDef, RecordValue } from "@opensell/data";
import { api } from "../../lib/client.ts";
import { Icon } from "../icons.tsx";
import { localDate } from "./format.ts";

type Draft = Record<string, string | boolean>;

/** Add/edit dialog generated from an app's fields. `record` null means a new record. */
export function RecordForm(props: { app: AppDef; record: AppRecord | null; canAddCustomers?: boolean; onClose: () => void; onSaved: () => void }) {
  const { app, record } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(app.fields.map((f) => [f.slug, toInput(f, record?.values[f.slug])])));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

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
    <dialog ref={dialog} className="sheet" onClose={props.onClose}>
      <form onSubmit={save}>
        <header className="sheet-head">
          <h2>{record ? `Edit ${app.labelSingular}` : `New ${app.labelSingular}`}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet-body">
          {record && (record.customerId || record.archivedAt) && (
            <div className="record-flags">
              {record.customerId && <span className="pill pill--good">In customers</span>}
              {record.archivedAt && <span className="pill">Archived {new Date(record.archivedAt).toLocaleDateString()}</span>}
            </div>
          )}
          {app.fields.map((f) => (
            <Field key={f.slug} field={f} value={draft[f.slug]!} onChange={(v) => set(f.slug, v)} />
          ))}
          {error && <p className="notice">{error}</p>}
        </div>
        <footer className="sheet-foot">
          {record && (
            <button type="button" className="danger" onClick={remove} disabled={busy}>
              Delete
            </button>
          )}
          {record && (
            <button type="button" className="link-button" onClick={() => act(record.archivedAt ? "restore" : "archive")} disabled={busy}>
              {record.archivedAt ? "Restore" : "Archive"}
            </button>
          )}
          {record && props.canAddCustomers && !record.customerId && (
            <button type="button" className="link-button" onClick={() => act("customers")} disabled={busy}>
              Add to customers
            </button>
          )}
          <span className="sheet-foot__spacer" />
          <button type="submit" className="primary" disabled={busy}>
            {record ? "Save" : `Add ${app.labelSingular}`}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function Field({ field: f, value, onChange }: { field: FieldDef; value: string | boolean; onChange: (v: string | boolean) => void }) {
  const id = `field-${f.slug}`;
  if (f.type === "boolean") {
    return (
      <label className="check">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        {f.label}
      </label>
    );
  }
  const common = { id, required: f.required, value: String(value), onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  let control: React.ReactNode;
  switch (f.type) {
    case "text":
      control = <textarea rows={3} {...common} />;
      break;
    case "select":
      control = (
        <select {...common}>
          <option value="">—</option>
          {f.options?.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
      break;
    case "integer":
      control =
        f.widget === "money" ? (
          <input type="number" step="0.01" min="0" inputMode="decimal" {...common} />
        ) : (
          <input type="number" step="1" {...common} />
        );
      break;
    case "number":
      control = <input type="number" step="any" {...common} />;
      break;
    case "datetime":
      control = <input type={f.widget === "date" ? "date" : "datetime-local"} {...common} />;
      break;
    default: {
      const type = f.widget === "email" ? "email" : f.widget === "phone" ? "tel" : f.widget === "url" ? "url" : "text";
      control = <input type={type} {...common} />;
    }
  }
  return (
    <div className="field">
      <label htmlFor={id}>
        {f.label}
        {f.required && <span aria-hidden="true"> *</span>}
      </label>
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
