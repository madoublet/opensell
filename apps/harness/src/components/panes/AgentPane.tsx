import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/client.ts";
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

interface Turn {
  role: "user" | "agent";
  agent?: AgentMember["role"]; // which agent answered
  text: string;
  actions?: Action[];
  error?: boolean;
}

interface AgentInfo {
  agent: { provider: string; model: string } | null;
  team: TeamMember[];
  error: string | null;
  session: Totals | null;
  sessionByAgent: Record<string, Totals>;
  today: Totals;
}


const SESSION_KEY = "storerig.sessionId";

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

  async function send(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = draft.trim();
    if (!message || busy) return;
    setDraft("");
    setTurns((t) => [...t, { role: "user", text: message }]);
    setBusy(true);
    setLiveActions([]);

    const actions: Action[] = [];
    let reply: Turn | null = null;
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: sessionId.current, message, agent: activeAgent }),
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
        } else if (ev.type === "done") {
          sessionId.current = ev.sessionId;
          try {
            localStorage.setItem(SESSION_KEY, ev.sessionId);
          } catch {}
          reply = { role: "agent", agent: ev.agent, text: ev.text, actions };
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
    <section className="agent" aria-label="Assistant">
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
            {turn.role === "agent" ? <Markdown text={turn.text} /> : turn.text}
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
      <form className={`composer${multiline ? " is-multiline" : ""}`} onSubmit={send}>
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
          placeholder={placeholders[activeAgent]}
          aria-label={`Message the ${byRole[activeAgent]?.label ?? "Assistant"}`}
          disabled={busy}
        />
        <button type="submit" disabled={busy || !draft.trim()} aria-label="Send">
          <Icon name="send" size={16} />
        </button>
      </form>
      <UsageMeter session={session} today={today} live={busy} />
    </section>
  );
}

const agentNames: Record<string, string> = { builder: "Builder", designer: "Designer" };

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
