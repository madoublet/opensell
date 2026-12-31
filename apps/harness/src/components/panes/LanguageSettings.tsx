import { useEffect, useMemo, useState } from "react";
import type { Site } from "@opensell/site";
import { LanguagesIcon, PencilIcon, RefreshCwIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../lib/client.ts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

type Languages = Site["languages"];
export interface LanguageOption {
  code: string;
  name: string;
  english: string;
}

interface Status {
  languages: { code: string; name: string; main: boolean; total: number; translated: number; manual: number }[];
  busy: boolean;
  lastError: string | null;
  lastRun: string | null;
  model: string;
  ready: boolean;
}

/** The main language and the others, as chips with a picker (like shipping countries). */
export function LanguagePicker({ value, options, onChange }: { value: Languages; options: LanguageOption[]; onChange: (v: Languages) => void }) {
  const label = (code: string) => {
    const o = options.find((x) => x.code === code);
    return o ? (o.name === o.english ? o.name : `${o.name} (${o.english})`) : code;
  };
  const rest = options.filter((o) => o.code !== value.main && !value.others.includes(o.code as never));
  return (
    <div className="space-y-3">
      {value.others.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.others.map((code) => (
            <Badge key={code} variant="outline" className="gap-1 bg-background py-1 pr-1 pl-2 font-normal">
              {label(code)}
              <button type="button" className="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Remove ${label(code)}`} onClick={() => onChange({ ...value, others: value.others.filter((v) => v !== code) })}>
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      {value.others.length < 10 && (
        <Select value="" onValueChange={(code) => onChange({ ...value, others: [...value.others, code as Languages["main"]] })}>
          <SelectTrigger className="w-full max-w-64 bg-background">
            <SelectValue placeholder="Add a language" />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {rest.map((o) => (
              <SelectItem key={o.code} value={o.code}>
                {label(o.code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

export function MainLanguageSelect({ value, options, onChange }: { value: Languages; options: LanguageOption[]; onChange: (v: Languages) => void }) {
  return (
    <Select value={value.main} onValueChange={(main) => onChange({ ...value, main: main as Languages["main"], others: value.others.filter((o) => o !== main) })}>
      <SelectTrigger id="set-lang-main" className="w-full max-w-64 bg-background">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-72">
        {options.map((o) => (
          <SelectItem key={o.code} value={o.code}>
            {o.name === o.english ? o.name : `${o.name} (${o.english})`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * How far each saved language is translated, a button to translate what's missing now, and an
 * editor for any translation (hand-made ones are never replaced automatically).
 */
export function TranslationStatus({ version }: { version: number }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [editing, setEditing] = useState<{ code: string; name: string } | null>(null);
  const load = () =>
    api<Status>("/api/translations")
      .then(setStatus)
      .catch((e) => setError(String(e)));
  useEffect(() => {
    void load();
  }, [version]);
  // While a background run is going, check again every few seconds.
  useEffect(() => {
    if (!status?.busy) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [status]);

  async function translateNow() {
    setRunning(true);
    try {
      const s = await api<Status & { added: number }>("/api/translations", { method: "POST" });
      setStatus(s);
      toast.success(s.added ? `Translated ${s.added} ${s.added === 1 ? "text" : "texts"}. Your site updates in a moment.` : "Everything is already translated.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  if (error) return <p className="py-4 text-sm text-destructive">{error}</p>;
  if (!status) return null;
  const others = status.languages.filter((l) => !(l.main && l.total === 0));
  if (!others.length) return <p className="py-4 text-sm text-muted-foreground">Add a language and save to see its translation here.</p>;
  return (
    <div className="space-y-4 py-4">
      {!status.ready && (
        <Alert>
          <AlertDescription>Add an OpenRouter key in Settings → Keys to translate automatically. You can still translate texts by hand.</AlertDescription>
        </Alert>
      )}
      {status.lastError && status.ready && (
        <Alert variant="destructive">
          <AlertDescription>{status.lastError}</AlertDescription>
        </Alert>
      )}
      <ul className="divide-y rounded-md border">
        {others.map((l) => (
          <li key={l.code} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <div className="min-w-40 flex-1">
              <p className="text-sm font-medium">
                {l.name}
                {l.main && <span className="ml-2 text-xs font-normal text-muted-foreground">(the store's own wording)</span>}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {l.translated} of {l.total} texts translated{l.manual ? ` · ${l.manual} by hand` : ""}
              </p>
            </div>
            <Progress value={l.total ? (l.translated / l.total) * 100 : 100} className="w-32" />
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ code: l.code, name: l.name })}>
              <PencilIcon /> Edit
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Translated by <span className="font-mono">{status.model}</span> through OpenRouter. Only new or changed text is sent, so it costs a fraction of a cent.
        </p>
        <Button type="button" variant="outline" size="sm" disabled={running || status.busy || !status.ready} onClick={translateNow}>
          <RefreshCwIcon className={running || status.busy ? "animate-spin" : undefined} /> {running || status.busy ? "Translating…" : "Translate now"}
        </Button>
      </div>
      <TranslationEditor language={editing} onClose={() => setEditing(null)} onSaved={load} />
    </div>
  );
}

interface Entry {
  source: string;
  text: string | null;
  manual: boolean;
}

/** Every text in one language, side by side with its translation. Saving one marks it as written by hand. */
function TranslationEditor({ language, onClose, onSaved }: { language: { code: string; name: string } | null; onClose: () => void; onSaved: () => void }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [query, setQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const load = (code: string) =>
    api<{ strings: Entry[] }>(`/api/translations/${code}`)
      .then((d) => setEntries(d.strings))
      .catch((e) => toast.error(String(e)));
  useEffect(() => {
    setEntries(null);
    setDrafts({});
    setQuery("");
    if (language) void load(language.code);
  }, [language?.code]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entries ?? [];
    // Missing ones first, so they're easy to find.
    const sorted = [...list].sort((a, b) => Number(a.text !== null) - Number(b.text !== null));
    return q ? sorted.filter((e) => e.source.toLowerCase().includes(q) || (e.text ?? "").toLowerCase().includes(q)) : sorted;
  }, [entries, query]);

  async function put(source: string, text: string | null) {
    if (!language) return;
    setBusy(source);
    try {
      await api(`/api/translations/${language.code}`, { method: "PUT", body: JSON.stringify({ source, text }) });
      setDrafts(({ [source]: _, ...rest }) => rest);
      await load(language.code);
      onSaved();
      toast.success(text === null ? "Handed back to automatic translation." : "Saved. Your site updates in a moment.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open={language !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-2xl">
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-2">
            <LanguagesIcon className="size-4" /> {language?.name}
          </SheetTitle>
          <SheetDescription>Change any translation. Ones you save are kept as you wrote them; automatic translation only fills in the rest.</SheetDescription>
          <Input placeholder="Search texts" value={query} onChange={(e) => setQuery(e.target.value)} className="mt-2" />
        </SheetHeader>
        <div className="flex-1 space-y-5 overflow-y-auto p-4">
          {entries === null && <p className="text-sm text-muted-foreground">Loading…</p>}
          {shown.map((e) => {
            const draft = drafts[e.source];
            const value = draft ?? e.text ?? "";
            const long = e.source.length > 120 || e.source.includes("<");
            return (
              <div key={e.source} className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <p className="line-clamp-3 text-xs break-words whitespace-pre-wrap text-muted-foreground">{e.source}</p>
                  <div className="flex shrink-0 gap-1">
                    {e.text === null && <Badge variant="outline">Missing</Badge>}
                    {e.manual && <Badge variant="secondary">By hand</Badge>}
                  </div>
                </div>
                <Textarea
                  value={value}
                  rows={long ? 5 : 1}
                  className={long ? "font-mono text-xs" : "min-h-9"}
                  placeholder="Not translated yet: shown as written"
                  onChange={(ev) => setDrafts((d) => ({ ...d, [e.source]: ev.target.value }))}
                />
                {(draft !== undefined && draft !== (e.text ?? "")) || e.manual ? (
                  <ButtonGroup>
                    {draft !== undefined && draft !== (e.text ?? "") && (
                      <Button type="button" variant="outline" size="sm" disabled={busy === e.source || !draft.trim()} onClick={() => put(e.source, draft)}>
                        Save
                      </Button>
                    )}
                    {e.manual && (
                      <Button type="button" variant="outline" size="sm" disabled={busy === e.source} onClick={() => put(e.source, null)}>
                        <RotateCcwIcon /> Use automatic
                      </Button>
                    )}
                  </ButtonGroup>
                ) : null}
              </div>
            );
          })}
          {entries !== null && shown.length === 0 && <p className="text-sm text-muted-foreground">Nothing matches.</p>}
        </div>
      </SheetContent>
    </Sheet>
  );
}
