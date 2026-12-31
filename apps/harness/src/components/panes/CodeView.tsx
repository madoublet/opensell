import { useCallback, useEffect, useRef, useState } from "react";
import { FileCodeIcon, FileJsonIcon, ImageIcon, PlusIcon, RotateCwIcon, SaveIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { api, REQUEST_HEADER } from "../../lib/client.ts";
import { monaco, setSchemas } from "../../lib/monaco.ts";
import type { CodeFile, OpenFile } from "../../lib/code-files.ts";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface Listing {
  files: CodeFile[];
  schemas: { site: object; page: object };
}

/** One open file: its editor model, the server's version, and the edit it was last saved at. */
interface Open {
  model: monaco.editor.ITextModel;
  version: string;
  savedAt: number; // the model's alternative version id when it matched the server
}

const uriOf = (path: string) => monaco.Uri.parse(`file:///${path}`);
const isDark = () => document.documentElement.classList.contains("dark");

/** Saves a file, keeping the status code (409: changed meanwhile, 422: not valid). */
async function saveFile(path: string, content: string, version: string): Promise<{ ok: true; file: OpenFile } | { ok: false; status: number; error: string }> {
  const res = await fetch("/api/code/file", { method: "PUT", headers: { "content-type": "application/json", ...REQUEST_HEADER }, body: JSON.stringify({ path, content, version }) });
  const body = await res.json();
  return res.ok ? { ok: true, file: body } : { ok: false, status: res.status, error: body.error ?? `Couldn't save (${res.status})` };
}

/**
 * The website's files in Monaco, the editor from VS Code: site settings and pages as JSON
 * (checked against the site's schema as you type), custom sections as HTML. Saving validates
 * on the server too, records a History checkpoint and republishes the live site.
 */
export function CodeView({ version, onChange }: { version: number; onChange: () => void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [path, setPath] = useState("site.json");
  const [image, setImage] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState<{ kind: "invalid" | "conflict" | "error"; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [newPage, setNewPage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const open = useRef(new Map<string, Open>());
  const pathRef = useRef(path);
  pathRef.current = path;

  const markDirty = useCallback((p: string) => {
    const o = open.current.get(p);
    const isDirty = Boolean(o && o.model.getAlternativeVersionId() !== o.savedAt);
    setDirty((d) => (d.has(p) === isDirty ? d : new Set(isDirty ? [...d, p] : [...d].filter((x) => x !== p))));
  }, []);

  // The editor, once; it follows Open Sell's light or dark appearance.
  useEffect(() => {
    if (!holder.current) return;
    const ed = monaco.editor.create(holder.current, {
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      tabSize: 2,
      wordWrap: "on",
      scrollBeyondLastLine: false,
      theme: isDark() ? "vs-dark" : "vs",
      model: null,
    });
    editor.current = ed;
    const watch = new MutationObserver(() => monaco.editor.setTheme(isDark() ? "vs-dark" : "vs"));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    const models = open.current;
    return () => {
      watch.disconnect();
      ed.dispose();
      for (const o of models.values()) o.model.dispose();
      models.clear();
    };
  }, []);

  // The file list and schemas; again whenever something changed (the assistant, a save, an undo).
  useEffect(() => {
    let live = true;
    api<Listing>("/api/code")
      .then(async (l) => {
        if (!live) return;
        setListing(l);
        setSchemas(l.schemas);
        // Files open here but changed elsewhere: take the new version unless there are unsaved edits.
        for (const [p, o] of open.current) {
          if (o.model.getAlternativeVersionId() !== o.savedAt) continue;
          const file = await api<OpenFile>(`/api/code/file?path=${encodeURIComponent(p)}`).catch(() => null);
          if (!file) continue;
          if (file.version !== o.version) {
            o.model.setValue(file.content);
            Object.assign(o, { version: file.version, savedAt: o.model.getAlternativeVersionId() });
          }
        }
      })
      .catch((e) => setProblem({ kind: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [version]);

  // Opening a file: from memory if it's been open, else from the server.
  useEffect(() => {
    let live = true;
    setProblem(null);
    const show = (o: Open) => {
      setImage(null);
      editor.current?.setModel(o.model);
      editor.current?.focus();
    };
    const known = open.current.get(path);
    if (known) return show(known);
    api<OpenFile>(`/api/code/file?path=${encodeURIComponent(path)}`)
      .then((file) => {
        if (!live) return;
        if (file.kind === "image") {
          editor.current?.setModel(null);
          setImage(file.content);
          return;
        }
        const model = monaco.editor.getModel(uriOf(path)) ?? monaco.editor.createModel(file.content, file.kind === "html" ? "html" : "json", uriOf(path));
        const o: Open = { model, version: file.version, savedAt: model.getAlternativeVersionId() };
        model.onDidChangeContent(() => markDirty(path));
        open.current.set(path, o);
        show(o);
      })
      .catch((e) => live && setProblem({ kind: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [path, markDirty]);

  const save = useCallback(async () => {
    const p = pathRef.current;
    const o = open.current.get(p);
    if (!o || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const r = await saveFile(p, o.model.getValue(), o.version);
      if (!r.ok) {
        setProblem({ kind: r.status === 409 ? "conflict" : r.status === 422 ? "invalid" : "error", message: r.error });
        return;
      }
      // The saved file can differ slightly (defaults filled in, JSON tidied): show what was saved, undoably.
      if (r.file.content !== o.model.getValue()) o.model.pushEditOperations([], [{ range: o.model.getFullModelRange(), text: r.file.content }], () => null);
      Object.assign(o, { version: r.file.version, savedAt: o.model.getAlternativeVersionId() });
      markDirty(p);
      toast.success("Saved. The live site updates in a moment.");
      onChange();
    } finally {
      setSaving(false);
    }
  }, [saving, markDirty, onChange]);

  // ⌘S / Ctrl+S saves.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    editor.current?.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void saveRef.current());
  }, []);

  /** Throws away unsaved edits and loads the file as it is now. */
  const reload = async () => {
    const o = open.current.get(path);
    const file = await api<OpenFile>(`/api/code/file?path=${encodeURIComponent(path)}`);
    if (o) {
      o.model.setValue(file.content);
      Object.assign(o, { version: file.version, savedAt: o.model.getAlternativeVersionId() });
      markDirty(path);
    }
    setProblem(null);
  };

  const createPage = async (slug: string) => {
    try {
      const file = await api<OpenFile>("/api/code/file", { method: "POST", body: JSON.stringify({ path: `pages/${slug}.json` }) });
      setNewPage(null);
      onChange();
      setPath(file.path);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async () => {
    try {
      await api(`/api/code/file?path=${encodeURIComponent(path)}`, { method: "DELETE" });
      open.current.get(path)?.model.dispose();
      open.current.delete(path);
      setDirty((d) => new Set([...d].filter((x) => x !== path)));
      setPath(path.includes("/") && path.endsWith(".html") ? `${path.split("/").slice(0, 2).join("/")}.json` : "site.json");
      onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const current = listing?.files.find((f) => f.path === path);
  const deletable = current && (current.kind === "html" || (current.kind === "json" && path.startsWith("pages/") && path !== "pages/home.json"));
  const groups: { title: string; files: CodeFile[] }[] = listing
    ? [
        { title: "Site", files: listing.files.filter((f) => f.path === "site.json") },
        { title: "Pages", files: listing.files.filter((f) => f.path.startsWith("pages/")) },
        { title: "Media", files: listing.files.filter((f) => f.kind === "image") },
      ]
    : [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Code"
        note={dirty.has(path) ? "Unsaved changes" : null}
        actions={
          <>
            <Button variant="outline" onClick={() => setNewPage("")}>
              <PlusIcon /> New page
            </Button>
            {deletable && (
              <Button variant="outline" size="icon" onClick={() => setConfirmDelete(true)} aria-label="Delete this file" title="Delete">
                <Trash2Icon />
              </Button>
            )}
            <Button variant="outline" onClick={() => void save()} disabled={!dirty.has(path) || saving || Boolean(image)}>
              <SaveIcon /> {saving ? "Saving…" : "Save"}
            </Button>
          </>
        }
      />
      <div className="grid min-h-[420px] flex-1 grid-cols-[220px_minmax(0,1fr)] gap-4 max-[700px]:grid-cols-1">
        <nav aria-label="Files" className="min-h-0 overflow-y-auto pr-1 text-sm max-[700px]:max-h-48">
          {groups.map((g) =>
            g.files.length ? (
              <div key={g.title} className="mb-4">
                <p className="mb-1 px-2 text-xs font-medium text-muted-foreground">{g.title}</p>
                <ul className="grid gap-px">
                  {g.files.map((f) => {
                    const Glyph = f.kind === "image" ? ImageIcon : f.kind === "html" ? FileCodeIcon : FileJsonIcon;
                    const nested = f.kind === "html";
                    return (
                      <li key={f.path}>
                        <button
                          type="button"
                          onClick={() => setPath(f.path)}
                          title={f.label ? `${f.label} (${f.path})` : f.path}
                          className={cn(
                            "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground",
                            nested && "pl-6",
                            f.path === path && "bg-accent text-foreground",
                          )}
                        >
                          <Glyph className="size-3.5 shrink-0" />
                          <span className="truncate">{nested ? f.path.split("/").pop() : f.path.replace(/^(pages|media)\//, "")}</span>
                          {dirty.has(f.path) && <span className="ml-auto size-1.5 shrink-0 rounded-full bg-foreground" aria-label="Unsaved" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null,
          )}
        </nav>
        <div className="flex min-h-0 flex-col gap-3">
          {problem && (
            <Alert variant={problem.kind === "conflict" ? "default" : "destructive"}>
              <AlertTitle>{problem.kind === "invalid" ? "Not saved: fix these first" : problem.kind === "conflict" ? "Changed elsewhere" : "Something went wrong"}</AlertTitle>
              <AlertDescription>
                <p className="font-mono text-xs whitespace-pre-wrap">{problem.message}</p>
                {problem.kind === "conflict" && (
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => void reload()}>
                    <RotateCwIcon /> Load the latest version (discards your edits)
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="truncate font-mono">{path}</span>
            <span className="shrink-0">{current?.label}</span>
          </div>
          {image && (
            <div className="grid flex-1 place-items-center rounded-lg border bg-muted/40 p-4">
              <img src={image} alt={path} className="max-h-[60vh] max-w-full object-contain" />
            </div>
          )}
          <div ref={holder} className={cn("min-h-0 flex-1 overflow-hidden rounded-lg border", image && "hidden")} />
        </div>
      </div>

      <Dialog open={newPage !== null} onOpenChange={(o) => !o && setNewPage(null)}>
        <DialogContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newPage) void createPage(newPage);
            }}
          >
            <DialogHeader>
              <DialogTitle>New page</DialogTitle>
              <DialogDescription>It starts with one text section. Add it to the menu in site.json's navigation.</DialogDescription>
            </DialogHeader>
            <div className="my-4 space-y-2">
              <Label htmlFor="code-new-page">Address</Label>
              <div className="flex items-center gap-1 font-mono text-sm">
                <span className="text-muted-foreground">/</span>
                <Input id="code-new-page" autoFocus value={newPage ?? ""} placeholder="our-story" onChange={(e) => setNewPage(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} />
              </div>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={!newPage || !/^[a-z0-9][a-z0-9-]*$/.test(newPage)}>
                Create page
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {current?.label ?? path}?</AlertDialogTitle>
            <AlertDialogDescription>It comes off the live site when it republishes. You can bring it back from History.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
