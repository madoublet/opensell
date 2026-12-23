import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/client.ts";
import { prepareImage, type PreparedImage } from "../../lib/images.ts";
import type { AgentStreamEvent } from "../../pages/api/agent/index.ts";
import { Icon } from "../icons.tsx";
import { Markdown } from "../Markdown.tsx";
import { AgentTeam, type AgentMember } from "../AgentBubbles.tsx";
import { ModelLogo } from "../ModelBadge.tsx";
import { addUsage, emptyTotals, UsageMeter, type Totals } from "../UsageMeter.tsx";

interface Action {
  tool: string;
  ok: boolean;
  agent?: string; // set when a teammate (builder, designer) made the call
  display?: { image?: string };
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
  get_site_info: "Checked the website",
  get_page: "Read a page",
  list_block_types: "Checked page sections",
  update_site_settings: "Updated site title",
  update_page_block: "Edited the website",
  add_page_block: "Added a section",
  remove_page_block: "Removed a section",
  create_page: "Created a page",
  generate_image: "Created an image",
  inspect_page: "Looked at the page",
  get_site_styles: "Checked site styles",
  update_site_styles: "Updated site styles",
  get_brand_settings: "Checked brand colours",
  update_brand_settings: "Updated brand colours",
  ask_builder: "Handed off to the Builder",
  get_cart_settings: "Checked the cart",
  update_cart_settings: "Updated the cart",
  list_site_forms: "Checked website forms",
  save_site_form: "Set up a website form",
  delete_site_form: "Deleted a website form",
  list_themes: "Checked themes",
  apply_theme: "Changed the theme",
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

export function AgentPane({ storeName, onActions }: { storeName: string; onActions: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([
    {
      role: "agent",
      text: `Hi! Tell me about ${storeName} — what you sell and how you work — and I'll set up products, checkout and any tools you need, like bookings or a client list.`,
    },
  ]);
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
        headers: { "content-type": "application/json" },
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
    if (actions.length) onActions();
    loadInfo().catch(() => {}); // reconcile live totals with what was recorded
  }

  const members: AgentMember[] = info?.agent
    ? [{ role: "assistant", label: "Assistant", provider: info.agent.provider, model: info.agent.model }, ...info.team]
    : [];
  const byRole = Object.fromEntries(members.map((m) => [m.role, m])) as Partial<Record<AgentMember["role"], AgentMember>>;

  return (
    <section
      className={`agent${dragging ? " is-dropping" : ""}`}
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
      <header className="agent-head">
        <div className="agent-head-row">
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
            <span className="muted">{info?.error ? "AI provider not set up" : ""}</span>
          )}
        </div>
      </header>
      <div className="agent-log">
        {turns.map((turn, i) => (
          <div key={i} className={`bubble ${turn.role}${turn.error ? " error" : ""}`}>
            {turn.agent && turn.agent !== "assistant" && byRole[turn.agent] && (
              <span className={`said-by said-by--${turn.agent}`}>
                <ModelLogo provider={byRole[turn.agent]!.provider} model={byRole[turn.agent]!.model} size={11} />
                {byRole[turn.agent]!.label}
              </span>
            )}
            <ActionChips actions={turn.actions} />
            {turn.images && turn.images.length > 0 && (
              <div className="sent-images">
                {turn.images.map((src, j) => (
                  <img key={j} src={src} alt="Image you sent" />
                ))}
              </div>
            )}
            {turn.role === "agent" ? <Markdown text={turn.text} /> : turn.text}
            {turn.checkpoint && <UndoBar checkpoint={turn.checkpoint} onChange={onActions} />}
          </div>
        ))}
        {busy && (
          <div className="bubble agent">
            <ActionChips actions={liveActions} />
            <div className="typing" aria-label="Working">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form className={`composer${multiline || attachments.length ? " is-multiline" : ""}`} onSubmit={send}>
        {attachments.length > 0 && (
          <div className="composer-attachments">
            {attachments.map((a, j) => (
              <span key={j} className="composer-thumb">
                <img src={a.preview} alt={a.name} />
                <button type="button" aria-label={`Remove ${a.name}`} onClick={() => setAttachments((list) => list.filter((_, k) => k !== j))}>
                  <Icon name="close" size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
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
        <button type="button" className="composer-attach" aria-label="Add images" title="Add images (or paste / drop them)" disabled={busy || attachments.length >= MAX_ATTACHMENTS} onClick={() => fileInput.current?.click()}>
          <Icon name="image" size={17} />
        </button>
        <button type="submit" disabled={busy || (!draft.trim() && attachments.length === 0)} aria-label="Send">
          <Icon name="send" size={16} />
        </button>
      </form>
      {attachError && <p className="composer-error">{attachError}</p>}
      <UsageMeter session={session} today={today} live={busy} />
    </section>
  );
}

const agentNames: Record<string, string> = { builder: "Builder", designer: "Designer" };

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
    <div className="undo-bar">
      {siteChanges.length > 0 && (
        <div className="undo-bar__row">
          <span className="undo-bar__what">
            {undoId ? "Undone: " : "Changed: "}
            {siteChanges.join(", ")}
          </span>
          {undoId ? (
            <button type="button" className="undo-bar__btn" disabled={busy} onClick={() => run(undoId, () => setUndoId(null))}>
              {busy ? "Redoing…" : "Redo"}
            </button>
          ) : (
            <button type="button" className="undo-bar__btn" disabled={busy} onClick={() => run(checkpoint.id, (cp) => setUndoId(cp?.id ?? null))}>
              {busy ? "Undoing…" : "Undo"}
            </button>
          )}
        </div>
      )}
      {checkpoint.external.length > 0 && (
        <p className="undo-bar__external" title="These happened outside your website, so Undo leaves them as they are.">
          Not undoable here: {checkpoint.external.map((e) => e.label.toLowerCase()).join(", ")}
        </p>
      )}
      {error && <p className="undo-bar__external">{error}</p>}
    </div>
  );
}

function ActionChips({ actions }: { actions?: Action[] }) {
  if (!actions?.length) return null;
  const images = actions.filter((a) => a.display?.image);
  return (
    <>
      <ul className="actions">
        {actions.map((a, j) => (
          <li key={j} className={`${a.ok ? "" : "failed"}${a.agent ? " by-teammate" : ""}`}>
            <Icon name={a.ok ? "check" : "alert"} size={13} />
            {a.agent && <strong>{agentNames[a.agent] ?? a.agent}:</strong>}
            {actionLabels[a.tool] ?? a.tool}
          </li>
        ))}
      </ul>
      {images.length > 0 && (
        <div className="chat-images">
          {images.map((a, j) => (
            <a key={j} href={a.display!.image} target="_blank" rel="noreferrer">
              <img src={a.display!.image} alt="Generated image" loading="lazy" />
            </a>
          ))}
        </div>
      )}
    </>
  );
}
