import type { CommerceStats, Order } from "@opensell/data";
import { buildAnalytics, periodStart, type Analytics, type SiteStats } from "./analytics.ts";
import type { StoreContext } from "./server.ts";

export interface StoreReport {
  stripeConfigured: boolean;
  analytics: Analytics;
  stats: CommerceStats | null;
  signups: { app: string; label: string; count: number }[];
  aiSpend: number;
  problems: string[];
}

/**
 * The dashboard's figures for the last `days`: Stripe orders and money figures, the site's own
 * visitor and shopping counters, and Open Sell's data (form sign-ups, AI spend). Each source is
 * optional: what can't be read is left empty and named in `problems`.
 */
export async function storeReport(c: StoreContext, days: number): Promise<StoreReport> {
  const start = periodStart(days);
  const prevStart = new Date(start.getTime() - days * 86_400_000);
  const problems: string[] = [];
  const note = (what: string) => (err: unknown) => {
    problems.push(`${what}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  };

  const [orders, products, site, stats] = await Promise.all([
    c.commerce ? allOrdersSince(c.commerce, prevStart).catch(note("Orders")) : null,
    c.commerce ? c.commerce.listProducts().catch(note("Products")) : null,
    c.siteConfig ? c.siteConfig.stats(prevStart.toISOString().slice(0, 10)).catch(note("Site visits")) : null,
    c.commerce ? c.commerce.stats(start).catch(note("Payment totals")) : null,
  ]);

  // label is the app's name for that many records ("1 registration", "3 registrations").
  const signups: StoreReport["signups"] = [];
  for (const app of await c.apps.list()) {
    const records = await c.apps.listRecords(app.slug, { archived: "all", limit: 5000 });
    const count = records.filter((r) => new Date(r.createdAt) >= start).length;
    if (count) signups.push({ app: app.slug, label: count === 1 ? app.labelSingular : app.label, count });
  }
  const usage = await c.usage.totalsByAgent({ since: start });

  return {
    stripeConfigured: Boolean(c.commerce),
    analytics: buildAnalytics({ days, orders: orders ?? [], products: products ?? [], site: (site as SiteStats | null) ?? { rows: [], visitors: [] } }),
    stats,
    signups,
    aiSpend: Object.values(usage).reduce((n, t) => n + (t.costUsd ?? 0), 0),
    problems,
  };
}

/** Every completed order since a date (newest first), a page of 100 at a time, up to 3,000. */
async function allOrdersSince(commerce: NonNullable<StoreContext["commerce"]>, since: Date): Promise<Order[]> {
  const all: Order[] = [];
  let after: string | undefined;
  for (let page = 0; page < 30; page++) {
    const batch = await commerce.listOrders({ since, limit: 100, startingAfter: after });
    all.push(...batch);
    if (batch.length < 100) break;
    after = batch[batch.length - 1]!.id;
  }
  return all;
}
