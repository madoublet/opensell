import { ModelLogo, modelDisplayName } from "./ModelBadge.tsx";

export interface AgentMember {
  role: "assistant" | "designer" | "builder";
  label: string;
  provider: string;
  model: string;
}

const blurbs: Record<AgentMember["role"], string> = {
  assistant: "Everyday help. Brings in teammates when needed.",
  designer: "Makes product photos, hero images and banners.",
  builder: "A stronger model for big, multi-step jobs.",
};

const providerNames: Record<string, string> = { anthropic: "Anthropic", openrouter: "OpenRouter", "openai-compatible": "Self-hosted" };

/**
 * The AI team as bubbles: the main assistant first (it brings teammates in, and they
 * bounce while working), then its teammates. Clicking a bubble talks to that agent directly.
 */
export function AgentTeam(props: {
  main: AgentMember;
  team: AgentMember[];
  selected: AgentMember["role"];
  working: Set<string>;
  costs: Record<string, number>; // this session, per agent
  sessionCost: number; // this session, all agents
  live: boolean; // a turn is running
  onSelect: (role: AgentMember["role"]) => void;
}) {
  const members = [props.main, ...props.team];
  const picked = members.find((m) => m.role === props.selected) ?? props.main;
  const pickedWorking = props.working.has(picked.role);

  const bubble = (m: AgentMember) => {
    const isSelected = props.selected === m.role;
    return (
      <button
        key={m.role}
        type="button"
        role="radio"
        aria-checked={isSelected}
        aria-label={`${m.label}${props.working.has(m.role) ? ", working" : ""}`}
        className={`bubble-agent bubble-agent--${m.role}${isSelected ? " is-selected" : ""}${props.working.has(m.role) ? " is-working" : ""}`}
        onClick={() => props.onSelect(m.role === props.selected && m.role !== "assistant" ? "assistant" : m.role)}
        title={`${m.label}: ${blurbs[m.role]}${props.costs[m.role] ? ` ($${props.costs[m.role]!.toFixed(3)} this session)` : ""}`}
      >
        <ModelLogo provider={m.provider} model={m.model} size={17} />
      </button>
    );
  };

  return (
    <div className="team">
      <div className="team-bubbles" role="radiogroup" aria-label="Who to ask">
        {members.map(bubble)}
      </div>
      <div className="team-caption" aria-live="polite">
        <div className="team-caption__title">
          <span className="team-caption__name">{picked.label}</span>
          {pickedWorking ? (
            <span className="team-caption__pill is-working">working…</span>
          ) : (
            <span className={`team-caption__pill${props.live ? " is-live" : ""}`} title="What this conversation has cost so far, across all agents">
              ${props.sessionCost.toFixed(props.sessionCost > 0 && props.sessionCost < 0.01 ? 3 : 2)} this session
            </span>
          )}
        </div>
        <div className="team-caption__model">
          {modelDisplayName(picked.model)} · {providerNames[picked.provider] ?? picked.provider}
        </div>
      </div>
    </div>
  );
}
