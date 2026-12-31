import type { APIRoute } from "astro";
import { checkKey } from "../../lib/assistant-key.ts";
import { getContext, json } from "../../lib/server.ts";

const DAYS = 30;

/**
 * The shopping assistant's dashboard: messages and cost per day and its recent answers (from the
 * live site's D1, through the admin route), plus the OpenRouter key's spend and limit.
 * Chats in Open Sell's preview aren't counted.
 */
export const GET: APIRoute = async () => {
  const { storefront, siteConfig } = await getContext();
  const [site, key] = await Promise.all([storefront.store.getSite(), storefront.assistantKey.current()]);
  const since = new Date(Date.now() - (DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  const published = Boolean(storefront.liveUrl);
  const notes: string[] = [];
  const [stats, recent, spend] = await Promise.all([
    published ? siteConfig.stats(since).catch(() => (notes.push("Couldn't reach your live site for usage."), null)) : null,
    published ? siteConfig.assistantLog(50).catch(() => null) : null,
    key ? checkKey(key.key).catch(() => null) : null,
  ]);
  const byDay = new Map<string, { messages: number; cost: number }>();
  for (let i = 0; i < DAYS; i++) byDay.set(new Date(Date.parse(since) + i * 86_400_000).toISOString().slice(0, 10), { messages: 0, cost: 0 });
  for (const r of stats?.rows ?? []) {
    const d = byDay.get(r.day);
    if (!d || r.kind !== "assistant") continue;
    if (r.key === "messages") d.messages += r.count;
    if (r.key === "cost_micro") d.cost += r.count / 1_000_000;
  }
  const daily = [...byDay].map(([day, v]) => ({ day, ...v }));
  const today = daily[daily.length - 1]!;
  return json({
    enabled: site.assistant.enabled && Boolean(key),
    name: site.assistant.name,
    model: site.assistant.model,
    dailyLimit: site.assistant.dailyLimit,
    keySource: key?.source ?? null,
    published,
    daily,
    totals: { messages: daily.reduce((n, d) => n + d.messages, 0), cost: daily.reduce((n, d) => n + d.cost, 0), today: today.messages },
    recent: (recent ?? []).map((e) => ({ id: e.id, at: e.at, question: e.question, answer: e.answer, tools: e.tools ? e.tools.split(",") : [], cost: e.cost_micro / 1_000_000 })),
    spend, // { label, limit, usage } in dollars, for the whole key
    notes,
  });
};
