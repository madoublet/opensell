import { useEffect, useMemo, useState } from "react";
import { CheckCircle2Icon, CircleAlertIcon, RefreshCwIcon } from "lucide-react";
import type { EnvSetting } from "../../lib/env-settings.ts";
import { api } from "../../lib/client.ts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Group = EnvSetting["group"];
export type Setting = EnvSetting & { set: boolean; value: string; hint: string };
export type Ready = { ai: boolean; stripe: boolean; hosting: boolean };
type Check = { ok: boolean; message: string } | null;
interface EnvState {
  settings: Setting[];
  ready: Ready;
}

export const GROUPS: Record<Group, { title: string; description: string }> = {
  ai: { title: "AI assistant", description: "The model that builds and runs your store with you. OpenRouter is easiest: one key covers the assistant and its Builder and Designer teammates." },
  stripe: { title: "Payments", description: "Your products, customers, checkout and orders live in your payment provider's account: Stripe, Square or Shopify." },
  hosting: { title: "Hosting", description: "Where your live website is published: your own Cloudflare or AWS account. You can preview the site without this." },
  store: { title: "Store", description: "General settings for Open Sell." },
};

const DEFAULT = "__default"; // Select items can't have an empty value
const ZONES = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];

/**
 * Open Sell's keys and connections, saved to its .env file. Each service has its own card and
 * Save, which checks the keys actually work. Saved secrets are never shown again, only their end.
 */
export function KeysSettings({ groups = ["ai", "stripe", "hosting", "store"], onSaved }: { groups?: Group[]; onSaved?: (ready: Ready) => void }) {
  const [state, setState] = useState<EnvState | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<EnvState>("/api/settings/env")
      .then(setState)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  if (!state) return <p className="text-sm text-muted-foreground">{error ?? "Loading…"}</p>;
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <GroupCard
          key={g}
          group={g}
          settings={state.settings}
          ready={state.ready}
          onSaved={(next) => {
            setState(next);
            onSaved?.(next.ready);
          }}
        />
      ))}
    </div>
  );
}

export function GroupCard({ group, settings, ready, onSaved, step }: { group: Group; settings: Setting[]; ready: Ready; onSaved: (s: EnvState) => void; step?: number }) {
  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState<"save" | "check" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<Check>(null);
  const mine = settings.filter((s) => s.group === group);
  const current = (key: string) => (key in draft ? (draft[key] ?? "") : (settings.find((s) => s.key === key)?.value ?? ""));
  const visible = mine.filter((s) => !s.when || s.when.values.includes(current(s.when.key)));
  const dirty = Object.keys(draft).length > 0;
  const configured = group === "store" ? null : ready[group];
  const sections = useMemo(() => [...new Set(visible.map((s) => s.section ?? ""))], [visible]);

  async function save() {
    setBusy("save");
    setError(null);
    setCheck(null);
    try {
      const r = await api<EnvState & { checks: Record<string, Check> }>("/api/settings/env", { method: "PUT", body: JSON.stringify({ values: draft }) });
      setDraft({});
      setCheck(r.checks[group] ?? null);
      onSaved(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function recheck() {
    setBusy("check");
    try {
      setCheck((await api<{ check: Check }>("/api/settings/env", { method: "POST", body: JSON.stringify({ group }) })).check);
    } finally {
      setBusy(null);
    }
  }

  const set = (key: string, value: string | null) => setDraft((d) => ({ ...d, [key]: value }));
  const enter = (e: React.KeyboardEvent) => {
    // Inside Settings' own form: Enter saves this card, not the page.
    if (e.key === "Enter") {
      e.preventDefault();
      if (dirty) void save();
    }
  };

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-5">
        <CardTitle className="flex items-center gap-2">
          {step !== undefined && <span className="grid size-6 place-items-center rounded-full bg-muted text-xs tabular-nums">{step}</span>}
          {GROUPS[group].title}
          {configured !== null && (configured ? <Badge variant="outline">Set up</Badge> : <Badge variant="secondary">Not set up</Badge>)}
        </CardTitle>
        <CardDescription>{GROUPS[group].description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 py-5">
        {sections.map((section) => (
          <div key={section} className="space-y-4">
            {section && <p className="pt-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{section}</p>}
            {visible
              .filter((s) => (s.section ?? "") === section)
              .map((s) => (
                <Field key={s.key} setting={s} value={current(s.key)} edited={s.key in draft} onChange={(v) => set(s.key, v)} onKeyDown={enter} />
              ))}
          </div>
        ))}
        {error && (
          <Alert variant="destructive">
            <AlertDescription className="whitespace-pre-wrap">{error}</AlertDescription>
          </Alert>
        )}
        {check && (
          <Alert variant={check.ok ? "default" : "destructive"}>
            {check.ok ? <CheckCircle2Icon /> : <CircleAlertIcon />}
            <AlertDescription>{check.message}</AlertDescription>
          </Alert>
        )}
        <div className="flex items-center gap-2">
          <Button type="button" disabled={!dirty || busy !== null} onClick={() => void save()}>
            {busy === "save" ? "Saving…" : "Save"}
          </Button>
          {dirty && (
            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setDraft({})}>
              Discard
            </Button>
          )}
          {configured && !dirty && (
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void recheck()}>
              <RefreshCwIcon className={busy === "check" ? "animate-spin" : ""} /> Check connection
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Field({ setting: s, value, edited, onChange, onKeyDown }: { setting: Setting; value: string; edited: boolean; onChange: (v: string | null) => void; onKeyDown: (e: React.KeyboardEvent) => void }) {
  const id = `env-${s.key}`;
  let control: React.ReactNode;
  if (s.options || s.kind === "timezone") {
    const options = s.options ?? [{ value: "", label: `This computer's (${Intl.DateTimeFormat().resolvedOptions().timeZone})` }, ...ZONES.map((z) => ({ value: z, label: z.replace(/_/g, " ") }))];
    const fallback = s.key === "AI_PROVIDER" ? "anthropic" : "";
    control = (
      <Select value={value || fallback || DEFAULT} onValueChange={(v) => onChange(v === DEFAULT ? null : v)}>
        <SelectTrigger id={id} className="w-full max-w-md">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value || DEFAULT} value={o.value || DEFAULT}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else if (s.secret) {
    const saved = s.set && !edited;
    control = (
      <div className="flex max-w-md gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          value={edited ? value : ""}
          placeholder={saved ? `Saved (${s.hint}). Type to replace` : (s.placeholder ?? "")}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {saved && (
          <Button type="button" variant="ghost" onClick={() => onChange(null)}>
            Remove
          </Button>
        )}
      </div>
    );
  } else {
    control = <Input id={id} className="max-w-md font-mono" spellCheck={false} value={value} placeholder={s.placeholder ?? ""} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />;
  }
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{s.label}</Label>
      {control}
      {edited && s.secret && value === "" && s.set && <p className="text-xs text-amber-700">This key will be removed when you save.</p>}
      {s.help && <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">{s.help}</p>}
    </div>
  );
}
