import type { CommerceStats, Order, Product } from "@opensell/data";

/**
 * The dashboard: Stripe orders + the site's own counters (page and product views, visitors,
 * referrers, devices, countries, add-to-cart and checkout events) + Open Sell's data, over a
 * period and the one before it (for "vs previous" changes).
 */
export interface SiteStats {
  rows: { day: string; kind: string; key: string; count: number }[];
  visitors: { day: string; count: number }[];
}

export interface Analytics {
  days: number;
  currency: string;
  totals: Metrics;
  previous: Metrics;
  daily: { day: string; revenue: number; orders: number; visitors: number; pageviews: number }[];
  funnel: { visitors: number; productViews: number; addToCart: number; checkouts: number; orders: number };
  topProducts: { id: string; name: string; image: string | null; views: number; addToCart: number; units: number; revenue: number }[];
  topPages: { path: string; label: string; views: number }[]; // label names product pages
  referrers: { source: string; visits: number }[];
  devices: { device: string; visits: number }[];
  countries: { country: string; visits: number }[];
  hasSiteData: boolean; // the site has recorded anything yet
}

export interface Metrics {
  revenue: number;
  orders: number;
  aov: number; // average order value
  visitors: number;
  pageviews: number;
  productViews: number;
  conversion: number | null; // orders ÷ visitors (null without visitors)
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export function periodStart(days: number, now = new Date()): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - (days - 1));
  return d;
}

export function buildAnalytics(input: { days: number; now?: Date; orders: Order[]; site: SiteStats; products: Product[]; currency?: string }): Analytics {
  const now = input.now ?? new Date();
  const start = periodStart(input.days, now);
  const prevStart = new Date(start.getTime() - input.days * 86_400_000);
  const inCurrent = (day: string) => day >= dayOf(start);
  const inPrevious = (day: string) => day >= dayOf(prevStart) && day < dayOf(start);

  const paid = input.orders.filter((o) => o.paymentStatus === "paid" || o.paymentStatus === "no_payment_required");
  const currency = paid[0]?.currency ?? input.currency ?? "usd";
  const orderDay = (o: Order) => dayOf(new Date(o.createdAt));
  const rows = input.site.rows;
  const sumRows = (kind: string, pick: (day: string) => boolean) => rows.filter((r) => r.kind === kind && pick(r.day)).reduce((n, r) => n + r.count, 0);
  const visitorsIn = (pick: (day: string) => boolean) => input.site.visitors.filter((v) => pick(v.day)).reduce((n, v) => n + v.count, 0);

  const metrics = (pick: (day: string) => boolean): Metrics => {
    const os = paid.filter((o) => pick(orderDay(o)));
    const revenue = os.reduce((n, o) => n + o.amountTotal, 0);
    const visitors = visitorsIn(pick);
    return {
      revenue,
      orders: os.length,
      aov: os.length ? Math.round(revenue / os.length) : 0,
      visitors,
      pageviews: sumRows("pageview", pick),
      productViews: sumRows("product_view", pick),
      conversion: visitors ? os.length / visitors : null,
    };
  };

  const daily: Analytics["daily"] = [];
  for (let i = 0; i < input.days; i++) {
    const day = dayOf(new Date(start.getTime() + i * 86_400_000));
    const os = paid.filter((o) => orderDay(o) === day);
    daily.push({
      day,
      revenue: os.reduce((n, o) => n + o.amountTotal, 0),
      orders: os.length,
      visitors: visitorsIn((d) => d === day),
      pageviews: sumRows("pageview", (d) => d === day),
    });
  }

  const totals = metrics(inCurrent);
  const byKey = (kind: string) => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.kind === kind && inCurrent(r.day)) m.set(r.key, (m.get(r.key) ?? 0) + r.count);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };

  // Products: views and add-to-carts from the site, units and revenue from Stripe.
  const productStats = new Map<string, { views: number; addToCart: number; units: number; revenue: number }>();
  const stat = (id: string) => productStats.get(id) ?? productStats.set(id, { views: 0, addToCart: 0, units: 0, revenue: 0 }).get(id)!;
  for (const [id, n] of byKey("product_view")) stat(id).views += n;
  for (const [id, n] of byKey("add_to_cart")) stat(id).addToCart += n;
  for (const o of paid.filter((o) => inCurrent(orderDay(o)))) {
    for (const li of o.lineItems) {
      if (!li.productId) continue;
      const s = stat(li.productId);
      s.units += li.quantity;
      s.revenue += li.amountTotal;
    }
  }
  const productsById = new Map(input.products.map((p) => [p.id, p]));
  const topProducts = [...productStats.entries()]
    .map(([id, s]) => ({ id, name: productsById.get(id)?.name ?? "Archived product", image: productsById.get(id)?.images[0] ?? null, ...s }))
    .sort((a, b) => b.revenue - a.revenue || b.views - a.views)
    .slice(0, 8);

  return {
    days: input.days,
    currency,
    totals,
    previous: metrics(inPrevious),
    daily,
    funnel: {
      visitors: totals.visitors,
      productViews: totals.productViews,
      addToCart: byKey("event").find(([k]) => k === "add_to_cart")?.[1] ?? 0,
      checkouts: byKey("event").find(([k]) => k === "checkout")?.[1] ?? 0,
      orders: totals.orders,
    },
    topProducts,
    topPages: byKey("pageview")
      .slice(0, 8)
      .map(([path, views]) => {
        const product = /^\/products\/(prod_[A-Za-z0-9]+)$/.exec(path)?.[1];
        const label = path === "/" ? "Home page" : product ? (productsById.get(product)?.name ?? "Archived product") : path;
        return { path, label, views };
      }),
    referrers: byKey("referrer").slice(0, 6).map(([source, visits]) => ({ source, visits })),
    devices: byKey("device").map(([device, visits]) => ({ device, visits })),
    countries: byKey("country").slice(0, 6).map(([country, visits]) => ({ country, visits })),
    hasSiteData: rows.length > 0,
  };
}

export type { CommerceStats };
