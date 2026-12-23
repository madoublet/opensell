import { ulid } from "../db/ids.ts";
import type { Db } from "../db/index.ts";

export interface UsageEntry {
  sessionId: string;
  agent?: string; // defaults to "assistant"
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
}

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** True if any call in the total had unknown pricing, so costUsd is a lower bound. */
  costIncomplete: boolean;
  calls: number;
}

export class UsageRepo {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async record(e: UsageEntry): Promise<void> {
    await this.db
      .insertInto("ai_usage")
      .values({
        id: ulid(),
        session_id: e.sessionId,
        agent: e.agent ?? "assistant",
        provider: e.provider,
        model: e.model,
        input_tokens: e.inputTokens,
        output_tokens: e.outputTokens,
        cost_usd: e.costUsd,
        created_at: new Date().toISOString(),
      })
      .execute();
  }

  /** Totals per agent (assistant, builder, designer). */
  async totalsByAgent(filter: { sessionId?: string; since?: Date }): Promise<Record<string, UsageTotals>> {
    let q = this.db
      .selectFrom("ai_usage")
      .select((eb) => [
        "agent",
        eb.fn.sum<number>("input_tokens").as("input"),
        eb.fn.sum<number>("output_tokens").as("output"),
        eb.fn.coalesce(eb.fn.sum<number>("cost_usd"), eb.lit(0)).as("cost"),
        eb.fn.countAll<number>().as("calls"),
        eb.fn.count<number>("cost_usd").as("priced"),
      ])
      .groupBy("agent");
    if (filter.sessionId) q = q.where("session_id", "=", filter.sessionId);
    if (filter.since) q = q.where("created_at", ">=", filter.since.toISOString());
    const rows = await q.execute();
    return Object.fromEntries(
      rows.map((r) => [
        r.agent,
        {
          inputTokens: Number(r.input),
          outputTokens: Number(r.output),
          costUsd: Number(r.cost),
          costIncomplete: Number(r.priced) < Number(r.calls),
          calls: Number(r.calls),
        },
      ]),
    );
  }

  totals(filter: { sessionId?: string; since?: Date }): Promise<UsageTotals> {
    let q = this.db
      .selectFrom("ai_usage")
      .select((eb) => [
        eb.fn.coalesce(eb.fn.sum<number>("input_tokens"), eb.lit(0)).as("input"),
        eb.fn.coalesce(eb.fn.sum<number>("output_tokens"), eb.lit(0)).as("output"),
        eb.fn.coalesce(eb.fn.sum<number>("cost_usd"), eb.lit(0)).as("cost"),
        eb.fn.countAll<number>().as("calls"),
        eb.fn.count<number>("cost_usd").as("priced"),
      ]);
    if (filter.sessionId) q = q.where("session_id", "=", filter.sessionId);
    if (filter.since) q = q.where("created_at", ">=", filter.since.toISOString());
    return q.executeTakeFirstOrThrow().then((r) => ({
      inputTokens: Number(r.input),
      outputTokens: Number(r.output),
      costUsd: Number(r.cost),
      costIncomplete: Number(r.priced) < Number(r.calls),
      calls: Number(r.calls),
    }));
  }
}
