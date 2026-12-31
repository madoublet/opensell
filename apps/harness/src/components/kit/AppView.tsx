import { useEffect, useState } from "react";
import type { AppDef, AppRecord } from "@opensell/data";
import { useFetch } from "../panes/useFetch.ts";
import { loadProductNames } from "./format.ts";
import { ArchiveIcon, ArchiveRestoreIcon, PlusIcon, Trash2Icon, UserPlusIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CalendarView } from "./CalendarView.tsx";
import { KanbanView } from "./KanbanView.tsx";
import { RecordForm } from "./RecordForm.tsx";
import { TableView } from "./TableView.tsx";
import { Tiles } from "./Tiles.tsx";
import { useSelection } from "./selection.ts";
import { api } from "../../lib/client.ts";

/** Renders any custom app from its definition. */
export function AppView(props: { slug: string; version: number; onChange: () => void }) {
  const [local, setLocal] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const { data, error } = useFetch<{ app: AppDef; records: AppRecord[]; archivedCount: number; canAddCustomers: boolean }>(
    `/api/apps/${props.slug}${showArchived ? "?archived=1" : ""}`,
    [props.version, local],
  );
  const [editing, setEditing] = useState<AppRecord | null | undefined>(undefined); // undefined = closed, null = new
  const selection = useSelection();
  const [busy, setBusy] = useState(false);
  // Removing the whole app: what it takes with it (shown in the confirm), then the delete.
  const [removal, setRemoval] = useState<{ records: number; forms: string[]; places: string[] } | null>(null);
  const [removing, setRemoving] = useState(false);
  async function askRemove() {
    try {
      setRemoval((await api<{ removal: { records: number; forms: string[]; places: string[] } }>(`/api/apps/${props.slug}?remove=1`)).removal);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }
  async function remove() {
    setRemoving(true);
    try {
      await api(`/api/apps/${props.slug}`, { method: "DELETE" });
      toast.success("Removed.");
      setRemoval(null);
      location.hash = "#home";
      props.onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setRemoving(false);
    }
  }
  const [note, setNote] = useState<string | null>(null);

  // Product fields show product names, once they're loaded.
  const [, setNamesReady] = useState(false);
  useEffect(() => {
    if (data?.app.fields.some((f) => f.widget === "product")) void loadProductNames().then(() => setNamesReady(true));
  }, [data?.app]);

  // Records also arrive without the assistant (website forms, collected every 15s), so keep the
  // open view current. Paused while a record is open for editing or the tab is hidden.
  useEffect(() => {
    if (editing !== undefined) return;
    const timer = setInterval(() => document.visibilityState === "visible" && setLocal((n) => n + 1), 15_000);
    return () => clearInterval(timer);
  }, [editing]);

  // Forget ticks for records that are no longer on screen (archived, restored, switched view).
  const visible = new Set(data?.records.map((r) => r.id) ?? []);
  const stale = selection.ids.filter((id) => !visible.has(id));
  useEffect(() => {
    if (data && stale.length) selection.set(selection.ids.filter((id) => visible.has(id)));
  }, [data, stale.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!data) return null;
  const { app, records } = data;
  const viewProps = { app, records, onOpen: (r: AppRecord) => setEditing(r), selection };
  const noun = (n: number) => `${n} ${n === 1 ? app.labelSingular : app.label.toLowerCase()}`;

  async function bulk(action: "archive" | "restore" | "customers") {
    setBusy(true);
    setNote(null);
    try {
      const res = await api<{ changed?: number; added?: number; updated?: number; skipped?: number; failed?: unknown[] }>(`/api/apps/${app.slug}/records/bulk`, {
        method: "POST",
        body: JSON.stringify({ action, ids: selection.ids }),
      });
      if (action === "customers") {
        const parts = [`${res.added ?? 0} new`, `${res.updated ?? 0} already customers`];
        if (res.skipped) parts.push(`${res.skipped} without an email`);
        if (res.failed?.length) parts.push(`${res.failed.length} failed`);
        setNote(`Customers: ${parts.join(", ")}.`);
      } else {
        setNote(`${action === "archive" ? "Archived" : "Restored"} ${noun(res.changed ?? 0)}.`);
      }
      selection.set([]);
      setLocal((n) => n + 1);
      props.onChange();
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const selectable = app.view.type !== "calendar";

  return (
    <>
      <PageHeader
        title={app.label}
        actions={
          <>
            {!showArchived && (
              <Button variant="outline" onClick={() => setEditing(null)}>
                <PlusIcon /> Add {app.labelSingular}
              </Button>
            )}
            <Button variant="outline" size="icon" aria-label={`Remove ${app.label}`} title={`Remove ${app.label}`} onClick={() => void askRemove()}>
              <Trash2Icon />
            </Button>
          </>
        }
      />
      <AlertDialog open={removal !== null} onOpenChange={(o) => !o && setRemoval(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {app.label}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {removal?.records
                    ? `Its ${removal.records} ${removal.records === 1 ? "record is" : "records are"} deleted for good, archived ones too. This can't be undone.`
                    : "It has no records. This can't be undone."}
                </p>
                {removal && removal.places.length > 0 && (
                  <p>Its {removal.forms.length ? "form" : "list"} also comes off {removal.places.join(", ")}. You can bring that part of the website back from History.</p>
                )}
                {removal && removal.places.length === 0 && removal.forms.length > 0 && <p>Its website form is removed too.</p>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={removing} onClick={(e) => (e.preventDefault(), void remove())}>
              {removing ? "Removing…" : `Remove ${app.label}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Tiles
        app={app}
        records={records}
        tiles={!showArchived}
        lead={{
          label: showArchived ? `Archived ${app.label.toLowerCase()}` : app.label,
          value: String(records.length),
          note: app.publish ? (
            <span title={`Shows ${app.publish.fields.map((slug) => app.fields.find((f) => f.slug === slug)?.label ?? slug).join(", ")}`}>
              {app.publish.where.length
                ? `On your website when ${app.publish.where.map((w) => `${app.fields.find((f) => f.slug === w.field)?.label ?? w.field} is ${String(w.equals)}`).join(" and ")}`
                : "All shown on your website"}
            </span>
          ) : undefined,
        }}
      />

      {((selectable && records.length > 0) || data.archivedCount > 0 || showArchived) && (
        <div className="mb-3 flex min-h-9 items-center gap-3">
          {(data.archivedCount > 0 || showArchived) && (
            <Tabs value={showArchived ? "archived" : "active"} onValueChange={(v) => setShowArchived(v === "archived")}>
              <TabsList>
                <TabsTrigger value="active">Active</TabsTrigger>
                <TabsTrigger value="archived">
                  Archived <span className="text-muted-foreground tabular-nums">{data.archivedCount}</span>
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          <span className="flex-1" />
          {note && <span className="text-xs text-muted-foreground">{note}</span>}
          {selectable && records.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => selection.set(selection.size === records.length ? [] : records.map((r) => r.id))}>
              {selection.size === records.length ? "Clear selection" : "Select all"}
            </Button>
          )}
        </div>
      )}

      {app.view.type === "calendar" ? (
        <CalendarView {...viewProps} />
      ) : records.length === 0 ? (
        <EmptyState title={showArchived ? `No archived ${app.label.toLowerCase()}` : `No ${app.label.toLowerCase()} yet`}>
          {showArchived ? "Archived records show up here, and can be restored." : "Add one here, or ask the assistant to add them for you."}
        </EmptyState>
      ) : app.view.type === "kanban" ? (
        <KanbanView {...viewProps} />
      ) : (
        <TableView {...viewProps} />
      )}

      {selection.size > 0 && (
        <div role="toolbar" aria-label="Bulk actions" className="sticky bottom-0 z-10 mx-auto mt-4 flex w-fit items-center gap-3 rounded-full border bg-background/95 py-1.5 pr-1.5 pl-4 shadow-lg backdrop-blur">
          <span className="text-sm font-medium tabular-nums">{selection.size} selected</span>
          <ButtonGroup>
            {showArchived ? (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => bulk("restore")}>
                <ArchiveRestoreIcon /> Restore
              </Button>
            ) : (
              <>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => bulk("archive")}>
                  <ArchiveIcon /> Archive
                </Button>
                {data.canAddCustomers && (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => bulk("customers")}>
                    <UserPlusIcon /> Add to customers
                  </Button>
                )}
              </>
            )}
            <Button variant="outline" size="icon-sm" aria-label="Clear selection" onClick={() => selection.set([])}>
              <XIcon />
            </Button>
          </ButtonGroup>
        </div>
      )}

      {editing !== undefined && (
        <RecordForm
          key={editing?.id ?? "new"}
          app={app}
          record={editing}
          canAddCustomers={data.canAddCustomers}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            setLocal((n) => n + 1);
            props.onChange();
          }}
        />
      )}
    </>
  );
}
