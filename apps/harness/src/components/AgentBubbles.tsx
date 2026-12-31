import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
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
        className={cn(
          "grid size-9 place-items-center rounded-full border bg-background shadow-xs transition-[transform,box-shadow] duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:-translate-y-0.5 hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none",
          isSelected && "ring-2 ring-brand ring-offset-2 ring-offset-background",
          props.working.has(m.role) && "animate-[agent-bounce_0.9s_cubic-bezier(0.34,1.56,0.64,1)_infinite] ring-2 ring-brand/40 motion-reduce:animate-none",
        )}
        onClick={() => props.onSelect(m.role === props.selected && m.role !== "assistant" ? "assistant" : m.role)}
        title={`${m.label}: ${blurbs[m.role]}${props.costs[m.role] ? ` ($${props.costs[m.role]!.toFixed(3)} this session)` : ""}`}
      >
        <ModelLogo provider={m.provider} model={m.model} size={17} />
      </button>
    );
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2.5">
      <div className="flex items-center gap-2" role="radiogroup" aria-label="Who to ask">
        {members.map(bubble)}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5" aria-live="polite">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-base font-semibold tracking-tight">{picked.label}</span>
          {pickedWorking ? (
            <Badge>working…</Badge>
          ) : (
            <Badge variant="outline" className="font-normal text-muted-foreground tabular-nums" title="What this conversation has cost so far, across all agents">
              ${props.sessionCost.toFixed(props.sessionCost > 0 && props.sessionCost < 0.01 ? 3 : 2)} this session
            </Badge>
          )}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          {modelDisplayName(picked.model)} · {providerNames[picked.provider] ?? picked.provider}
        </div>
      </div>
    </div>
  );
}
