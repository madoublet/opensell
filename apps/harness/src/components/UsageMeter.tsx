export interface Totals {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  costIncomplete: boolean;
}

export const emptyTotals = (): Totals => ({ inputTokens: 0, outputTokens: 0, costUsd: 0, costIncomplete: false });

export function addUsage(t: Totals, u: { inputTokens: number; outputTokens: number; costUsd: number | null; agent?: string }): Totals {
  return {
    inputTokens: t.inputTokens + u.inputTokens,
    outputTokens: t.outputTokens + u.outputTokens,
    costUsd: t.costUsd + (u.costUsd ?? 0),
    costIncomplete: t.costIncomplete || u.costUsd === null,
  };
}

function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

function usd(t: Totals): string {
  const v = t.costUsd;
  const s = v === 0 ? "$0.00" : v < 0.01 ? `$${v.toFixed(4)}` : v < 1 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`;
  return t.costIncomplete ? `≥${s}` : s;
}

/** Token totals in small print under the composer. Updates live while a turn runs. */
export function UsageMeter({ session, today, live }: { session: Totals; today: Totals; live: boolean }) {
  const total = session.inputTokens + session.outputTokens;
  return (
    <p
      className={`mx-5 mt-1.5 mb-2 cursor-default truncate text-center text-[11px] text-muted-foreground tabular-nums ${live ? "text-foreground" : ""}`}
      title={`This chat: ${session.inputTokens.toLocaleString()} in / ${session.outputTokens.toLocaleString()} out tokens\nToday: ${(today.inputTokens + today.outputTokens).toLocaleString()} tokens, ${usd(today)}${session.costIncomplete || today.costIncomplete ? "\n≥ means some calls had no published price" : ""}`}
    >
      {tokens(total)} tokens this session · {tokens(today.inputTokens + today.outputTokens)} today ({usd(today)})
    </p>
  );
}
