import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PendingImage } from "../PendingImage.tsx";
import { api, REQUEST_HEADER } from "../../lib/client.ts";
import { prepareImage, type PreparedImage } from "../../lib/images.ts";
import type { AgentStreamEvent } from "../../pages/api/agent/index.ts";
import type { AgentFocus } from "../../lib/agent-focus.ts";
import { AlertTriangleIcon, ArrowUpIcon, CheckIcon, ImageIcon, Redo2Icon, Undo2Icon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Markdown } from "../Markdown.tsx";
import { AgentTeam, type AgentMember } from "../AgentBubbles.tsx";
import { ModelLogo } from "../ModelBadge.tsx";
import { addUsage, emptyTotals, UsageMeter, type Totals } from "../UsageMeter.tsx";

interface Action {
  tool: string;
  ok: boolean;
  agent?: string; // set when a teammate (builder, designer) made the call
  display?: { image?: string; approval?: { id: string; app: string; tool: string; summary: string } };
}

type TeamMember = AgentMember;

interface Checkpoint {
  id: string;
  changes: { kind: string; label: string }[];
  external: { tool: string; label: string }[];
}

interface Turn {
  role: "user" | "agent";
  agent?: AgentMember["role"]; // which agent answered
  checkpoint?: Checkpoint; // what this turn changed, for Undo
  text: string;
  images?: string[]; // previews of images the merchant sent
  actions?: Action[];
  error?: boolean;
}

const MAX_ATTACHMENTS = 4;

interface AgentInfo {
  agent: { provider: string; model: string } | null;
  team: TeamMember[];
  error: string | null;
  session: Totals | null;
  sessionByAgent: Record<string, Totals>;
  today: Totals;
}


const SESSION_KEY = "opensell.sessionId";

const placeholders: Record<AgentMember["role"], string> = {
  assistant: "Ask anything…",
  designer: "Describe an image for the Designer…",
  builder: "Give the Builder a bigger job…",
};

const actionLabels: Record<string, string> = {
  list_products: "Checked products",
  create_product: "Created a product",
  update_product: "Updated a product",
  create_checkout_link: "Made a checkout link",
  list_recent_orders: "Checked orders",
  get_website: "Checked the website",
  update_website: "Updated the website settings",
  list_section_types: "Checked section types",
  get_page: "Read a page",
  create_page: "Created a page",
  update_page: "Updated a page",
  delete_page: "Deleted a page",
  add_section: "Added a section",
  update_section: "Edited a section",
  move_section: "Moved a section",
  remove_section: "Removed a section",
  generate_image: "Created an image",
  ask_builder: "Handed off to the Builder",
  get_store_analytics: "Checked how the store is doing",
  list_site_forms: "Checked website forms",
  save_site_form: "Set up a website form",
  delete_site_form: "Deleted a website form",
  list_apps: "Checked your apps",
  create_app: "Built a new app",
  update_app: "Updated an app",
  list_records: "Looked up records",
  add_record: "Added a record",
  update_record: "Updated a record",
  delete_record: "Deleted a record",
};

function readSession(): string | undefined {
  try {
    return localStorage.getItem(SESSION_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Reads an NDJSON response body, calling `onEvent` for each line as it arrives. */
async function readEvents(res: Response, onEvent: (e: AgentStreamEvent) => void) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line));
  }
}

/** Tools that only read; anything else changed something, so the open view refreshes straight away. */
const READ_ONLY = /^(list_|get_|ask_builder$|create_checkout_link$)/;

export function AgentPane({ storeName, onActions, onClose, onFocus }: { storeName: string; onActions: () => void; onClose?: () => void; onFocus?: (focus: AgentFocus | null) => void }) {
  const greeting = (name: string): Turn => ({
    role: "agent",
    text: `Hi! Tell me about ${name} — what you sell and how you work — and I'll set up products, checkout and any tools you need, like bookings or a client list.`,
  });
  const [turns, setTurns] = useState<Turn[]>([greeting(storeName)]);
  // The store's name loads after the chat opens: keep the greeting current until the chat starts.
  useEffect(() => {
    setTurns((t) => (t.length === 1 && t[0]!.role === "agent" && t[0]!.text.startsWith("Hi! Tell me about") ? [greeting(storeName)] : t));
  }, [storeName]);
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<PreparedImage[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [liveActions, setLiveActions] = useState<Action[]>([]);
  const [info, setInfo] = useState<AgentInfo | null>(null);
  const [session, setSession] = useState<Totals>(emptyTotals);
  const [today, setToday] = useState<Totals>(emptyTotals);
  const [byAgent, setByAgent] = useState<Record<string, Totals>>({});
  const [activeAgent, setActiveAgent] = useState<AgentMember["role"]>("assistant");
  const [working, setWorking] = useState<Set<string>>(new Set());
  const input = useRef<HTMLTextAreaElement>(null);
  const [multiline, setMultiline] = useState(false);

  // Grow the message box with its text (CSS caps the height; past that it scrolls).
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    setMultiline(el.scrollHeight > 40);
  }, [draft]);
  const sessionId = useRef<string | undefined>(readSession());
  const endRef = useRef<HTMLDivElement>(null);

  const loadInfo = useCallback(async () => {
    const q = sessionId.current ? `?sessionId=${encodeURIComponent(sessionId.current)}` : "";
    const i = await api<AgentInfo>(`/api/agent${q}`);
    setInfo(i);
    setSession(i.session ?? emptyTotals());
    setToday(i.today);
    setByAgent(i.sessionByAgent ?? {});
  }, []);

  useEffect(() => {
    loadInfo().catch(() => {});
  }, [loadInfo]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, busy, liveActions]);

  async function attach(files: Iterable<File | Blob>) {
    setAttachError(null);
    const room = MAX_ATTACHMENTS - attachments.length;
    const list = [...files].filter((f) => f.type.startsWith("image/"));
    if (list.length > room) setAttachError(`Up to ${MAX_ATTACHMENTS} images per message`);
    const prepared: PreparedImage[] = [];
    for (const f of list.slice(0, Math.max(0, room))) {
      try {
        prepared.push(await prepareImage(f, f instanceof File ? f.name : "Pasted image"));
      } catch (err) {
        setAttachError(err instanceof Error ? err.message : String(err));
      }
    }
    if (prepared.length) setAttachments((a) => [...a, ...prepared]);
    input.current?.focus();
  }

  async function send(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = draft.trim();
    const images = attachments;
    if ((!message && images.length === 0) || busy) return;
    setDraft("");
    setAttachments([]);
    await sendMessage(message, images);
  }

  async function sendMessage(message: string, images: typeof attachments = []) {
    setAttachError(null);
    setTurns((t) => [...t, { role: "user", text: message, images: images.map((i) => i.preview) }]);
    setBusy(true);
    setLiveActions([]);

    const actions: Action[] = [];
    let reply: Turn | null = null;
    let checkpoint: Checkpoint | undefined;
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { ...REQUEST_HEADER, "content-type": "application/json" },
        body: JSON.stringify({ sessionId: sessionId.current, message, agent: activeAgent, images: images.map(({ mimeType, data }) => ({ mimeType, data })) }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? `Request failed (${res.status})`);
      await readEvents(res, (ev) => {
        if (ev.type === "activity") {
          setWorking((w) => {
            const next = new Set(w);
            if (ev.state === "start") next.add(ev.agent);
            else next.delete(ev.agent);
            return next;
          });
        } else if (ev.type === "usage") {
          setSession((s) => addUsage(s, ev.usage));
          setToday((s) => addUsage(s, ev.usage));
          const who = ev.usage.agent ?? "assistant";
          setByAgent((b) => ({ ...b, [who]: addUsage(b[who] ?? emptyTotals(), ev.usage) }));
        } else if (ev.type === "action") {
          actions.push({ tool: ev.action.tool, ok: ev.action.ok, agent: ev.action.agent, display: ev.action.display });
          setLiveActions([...actions]);
          if (ev.action.ok && !READ_ONLY.test(ev.action.tool)) onActions(); // show the change as it happens
        } else if (ev.type === "focus") {
          onFocus?.(ev.focus);
        } else if (ev.type === "checkpoint") {
          checkpoint = ev.checkpoint;
        } else if (ev.type === "done") {
          sessionId.current = ev.sessionId;
          try {
            localStorage.setItem(SESSION_KEY, ev.sessionId);
          } catch {}
          reply = { role: "agent", agent: ev.agent, text: ev.text, actions, checkpoint };
        } else if (ev.type === "error") {
          reply = { role: "agent", text: ev.error, actions, error: true };
        }
      });
    } catch (err) {
      reply = { role: "agent", text: err instanceof Error ? err.message : String(err), actions, error: true };
    }
    setTurns((t) => [...t, reply ?? { role: "agent", text: "The connection closed before I finished.", actions, error: true }]);
    setLiveActions([]);
    setWorking(new Set());
    setBusy(false);
    onFocus?.(null);
    if (actions.length) onActions();
    loadInfo().catch(() => {}); // reconcile live totals with what was recorded
  }

  const members: AgentMember[] = info?.agent
    ? [{ role: "assistant", label: "Assistant", provider: info.agent.provider, model: info.agent.model }, ...info.team]
    : [];
  const byRole = Object.fromEntries(members.map((m) => [m.role, m])) as Partial<Record<AgentMember["role"], AgentMember>>;

  return (
    <section
      className={cn("flex min-h-0 flex-col", dragging && "rounded-2xl outline-2 -outline-offset-8 outline-dashed outline-foreground/40")}
      aria-label="Assistant"
      onDragOver={(e) => {
        if (![...e.dataTransfer.items].some((i) => i.kind === "file")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!busy) void attach(e.dataTransfer.files);
      }}
    >
      <header className="px-3.5 pt-2.5 pb-1.5">
        <div className="flex items-start justify-between gap-3">
          {members.length > 0 ? (
            <AgentTeam
              main={members[0]!}
              team={members.slice(1)}
              selected={activeAgent}
              working={busy && activeAgent !== "assistant" ? new Set([...working, activeAgent]) : working}
              costs={Object.fromEntries(Object.entries(byAgent).map(([k, v]) => [k, v.costUsd]))}
              sessionCost={session.costUsd}
              live={busy}
              onSelect={setActiveAgent}
            />
          ) : (
            <span className="text-sm text-muted-foreground">{info?.error ? "AI provider not set up" : ""}</span>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Hide assistant"
              className="-mr-1.5 grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-4" />
            </button>
          )}
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto px-4 pt-4 pb-2 [&>*]:shrink-0">
        {turns.map((turn, i) => (
          <div key={i} className={bubbleClass(turn.role, turn.error)}>
            {turn.agent && turn.agent !== "assistant" && byRole[turn.agent] && (
              <span className="mb-1.5 inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-[11px] font-medium">
                <ModelLogo provider={byRole[turn.agent]!.provider} model={byRole[turn.agent]!.model} size={11} />
                {byRole[turn.agent]!.label}
              </span>
            )}
            <ActionChips actions={turn.actions} onDecided={busy ? undefined : (text) => void sendMessage(text)} />
            {turn.images && turn.images.length > 0 && (
              <div className="mb-1.5 flex flex-wrap gap-1.5">
                {turn.images.map((src, j) => (
                  <img key={j} src={src} alt="Image you sent" className="block max-h-30 max-w-30 rounded-lg border border-white/25" />
                ))}
              </div>
            )}
            {turn.role === "agent" ? <Markdown text={turn.text} /> : turn.text}
            {turn.checkpoint && <UndoBar checkpoint={turn.checkpoint} onChange={onActions} />}
          </div>
        ))}
        {busy && (
          <div className={bubbleClass("agent")}>
            <ActionChips actions={liveActions} />
            <div className="flex gap-1 py-1" aria-label="Working">
              {[0, 150, 300].map((d) => (
                <span key={d} className="size-1.5 animate-[blink_1.2s_ease-in-out_infinite] rounded-full bg-muted-foreground" style={{ animationDelay: `${d}ms` }} />
              ))}
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form
        className={cn(
          "mx-3 mt-2 mb-1 flex flex-wrap items-end gap-1.5 border bg-background py-1.5 pr-1.5 pl-4 shadow-sm transition-[border-radius,border-color] focus-within:border-foreground/30",
          multiline || attachments.length ? "rounded-2xl" : "rounded-full",
        )}
        onSubmit={send}
      >
        {attachments.length > 0 && (
          <div className="flex basis-full flex-wrap gap-2 pt-1.5 pb-0.5">
            {attachments.map((a, j) => (
              <span key={j} className="relative size-14 overflow-hidden rounded-lg border bg-muted">
                <img src={a.preview} alt={a.name} className="size-full object-cover" />
                <button
                  type="button"
                  className="absolute top-1 right-1 grid size-4.5 place-items-center rounded-full bg-black/70 text-white"
                  aria-label={`Remove ${a.name}`}
                  onClick={() => setAttachments((list) => list.filter((_, k) => k !== j))}
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          className="max-h-[40vh] min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent py-1.5 leading-5 outline-none placeholder:text-muted-foreground"
          ref={input}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter (or Enter while an IME is composing) adds a line.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.items].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()!).filter(Boolean);
            if (files.length) {
              e.preventDefault();
              void attach(files);
            }
          }}
          placeholder={placeholders[activeAgent]}
          aria-label={`Message the ${byRole[activeAgent]?.label ?? "Assistant"}`}
          disabled={busy}
        />
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void attach(e.target.files);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="rounded-full text-muted-foreground"
          aria-label="Add images"
          title="Add images (or paste / drop them)"
          disabled={busy || attachments.length >= MAX_ATTACHMENTS}
          onClick={() => fileInput.current?.click()}
        >
          <ImageIcon />
        </Button>
        <Button type="submit" size="icon" className="rounded-full" disabled={busy || (!draft.trim() && attachments.length === 0)} aria-label="Send">
          <ArrowUpIcon />
        </Button>
      </form>
      {attachError && <p className="mx-6 mt-0.5 text-xs text-destructive">{attachError}</p>}
      <UsageMeter session={session} today={today} live={busy} />
    </section>
  );
}

const agentNames: Record<string, string> = { builder: "Builder", designer: "Designer" };

/** Chat bubbles: the assistant's replies on a card, the merchant's in black. */
function bubbleClass(role: "user" | "agent", error?: boolean) {
  return cn(
    "max-w-[88%] rounded-2xl px-3.5 py-2.5 leading-relaxed [overflow-wrap:anywhere]",
    role === "agent" ? "self-start rounded-bl-md border bg-background" : "self-end whitespace-pre-wrap rounded-br-md bg-primary text-primary-foreground",
    error && "border-destructive text-destructive",
  );
}

/** Under a reply that changed the site: what changed, with Undo (and Redo after undoing). */
function UndoBar({ checkpoint, onChange }: { checkpoint: Checkpoint; onChange: () => void }) {
  const [undoId, setUndoId] = useState<string | null>(null); // set once undone; undoing it again is a redo
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(id: string, after: (cp: { id: string } | null) => void) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ checkpoint: { id: string } | null }>(`/api/history/${id}/undo`, { method: "POST" });
      after(res.checkpoint);
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const siteChanges = checkpoint.changes.map((c) => c.label);
  return (
    <div className="mt-2.5 flex flex-col gap-1 border-t pt-2">
      {siteChanges.length > 0 && (
        <div className="flex items-center justify-between gap-2.5">
          <span className="min-w-0 text-[11.5px] text-muted-foreground">
            {undoId ? "Undone: " : "Changed: "}
            {siteChanges.join(", ")}
          </span>
          {undoId ? (
            <Button variant="outline" size="xs" className="shrink-0" disabled={busy} onClick={() => run(undoId, () => setUndoId(null))}>
              <Redo2Icon /> {busy ? "Redoing…" : "Redo"}
            </Button>
          ) : (
            <Button variant="outline" size="xs" className="shrink-0" disabled={busy} onClick={() => run(checkpoint.id, (cp) => setUndoId(cp?.id ?? null))}>
              <Undo2Icon /> {busy ? "Undoing…" : "Undo"}
            </Button>
          )}
        </div>
      )}
      {checkpoint.external.length > 0 && (
        <p className="m-0 text-[11px] text-amber-700" title="These happened outside your website, so Undo leaves them as they are.">
          Not undoable here: {checkpoint.external.map((e) => e.label.toLowerCase()).join(", ")}
        </p>
      )}
      {error && <p className="m-0 text-[11px] text-destructive">{error}</p>}
    </div>
  );
}

/**
 * An installed app's action the assistant asked to run (a destructive tool). Approving tells Open
 * Sell's policy gate to let that exact call through once, then asks the assistant to go ahead.
 */
function ApprovalCard({ approval, onDecided }: { approval: NonNullable<NonNullable<Action["display"]>["approval"]>; onDecided?: (text: string) => void }) {
  const [state, setState] = useState<"open" | "busy" | "approved" | "declined">("open");
  const [error, setError] = useState<string | null>(null);
  async function decide(approve: boolean) {
    setState("busy");
    setError(null);
    try {
      await api(`/api/mcp-apps/approvals/${encodeURIComponent(approval.id)}`, { method: "POST", body: JSON.stringify({ approve }) });
      setState(approve ? "approved" : "declined");
      onDecided?.(approve ? `Approved: go ahead with ${approval.app}.` : `Declined: don't do that with ${approval.app}.`);
    } catch (e) {
      setState("open");
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <div className="mb-2.5 rounded-lg border bg-background p-3 text-foreground">
      <p className="m-0 text-xs font-medium text-muted-foreground">{approval.app} wants to</p>
      <p className="m-0 mt-0.5 text-sm">{approval.summary.replace(`${approval.app}: `, "")}</p>
      {state === "approved" || state === "declined" ? (
        <p className="m-0 mt-2 text-xs text-muted-foreground">{state === "approved" ? "Approved" : "Declined"}</p>
      ) : (
        <div className="mt-2 flex gap-1.5">
          <Button size="xs" disabled={state === "busy" || !onDecided} onClick={() => decide(true)}>
            Approve
          </Button>
          <Button size="xs" variant="outline" disabled={state === "busy" || !onDecided} onClick={() => decide(false)}>
            Decline
          </Button>
        </div>
      )}
      {error && <p className="m-0 mt-1 text-[11px] text-destructive">{error}</p>}
    </div>
  );
}

function ActionChips({ actions, onDecided }: { actions?: Action[]; onDecided?: (text: string) => void }) {
  if (!actions?.length) return null;
  const images = actions.filter((a) => a.display?.image);
  const approvals = actions.filter((a) => a.display?.approval);
  return (
    <>
      <ul className="mb-2 flex list-none flex-wrap gap-1.5 p-0">
        {actions.map((a, j) => (
          <li key={j}>
            <Badge variant={a.ok ? "secondary" : "outline"} className={cn("font-normal", !a.ok && "border-destructive/50 text-destructive")}>
              {a.ok ? <CheckIcon /> : <AlertTriangleIcon />}
              {a.agent && <strong className="font-semibold">{agentNames[a.agent] ?? a.agent}:</strong>}
              {actionLabels[a.tool] ?? (a.tool.startsWith("app_") ? `App: ${a.tool.split("_").slice(2).join(" ")}` : a.tool)}
            </Badge>
          </li>
        ))}
      </ul>
      {approvals.map((a) => (
        <ApprovalCard key={a.display!.approval!.id} approval={a.display!.approval!} onDecided={onDecided} />
      ))}
      {images.length > 0 && (
        <div className="mb-2.5 grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1.5">
          {images.map((a, j) => (
            <a key={j} href={a.display!.image} target="_blank" rel="noreferrer">
              <PendingImage src={a.display!.image!} alt="Generated image" className="aspect-square w-full rounded-lg border" />
            </a>
          ))}
        </div>
      )}
    </>
  );
}
