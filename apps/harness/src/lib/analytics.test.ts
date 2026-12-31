import { describe, expect, it } from "vitest";
import type { Order } from "@opensell/data";
import { buildAnalytics } from "./analytics.ts";

const now = new Date("2026-12-23T15:00:00Z");
const order = (day: string, amount: number, productId = "prod_a"): Order => ({
  id: `cs_${day}_${amount}`,
  createdAt: new Date(`${day}T12:00:00Z`),
  amountTotal: amount,
  currency: "usd",
  customerId: null,
  customerEmail: null,
  customerName: null,
  lineItems: [{ description: "Shoe", quantity: 1, amountTotal: amount, productId, priceId: "price_a" }],
  paymentStatus: "paid",
  mode: "payment",
  dashboardUrl: "",
});

describe("buildAnalytics", () => {
  it("totals the period, compares with the previous one, and builds the funnel and top lists", () => {
    const a = buildAnalytics({
      days: 7,
      now,
      orders: [order("2026-12-23", 12000), order("2026-12-20", 8000, "prod_b"), order("2026-12-10", 5000)],
      products: [{ id: "prod_a", name: "Runner", images: ["a.jpg"] } as never],
      site: {
        rows: [
          { day: "2026-12-23", kind: "pageview", key: "/", count: 40 },
          { day: "2026-12-22", kind: "pageview", key: "/products/prod_a", count: 10 },
          { day: "2026-12-22", kind: "product_view", key: "prod_a", count: 10 },
          { day: "2026-12-22", kind: "add_to_cart", key: "prod_a", count: 3 },
          { day: "2026-12-22", kind: "event", key: "add_to_cart", count: 3 },
          { day: "2026-12-22", kind: "event", key: "checkout", count: 2 },
          { day: "2026-12-22", kind: "referrer", key: "instagram.com", count: 5 },
          { day: "2026-12-14", kind: "pageview", key: "/", count: 99 }, // previous period
        ],
        visitors: [
          { day: "2026-12-23", count: 20 },
          { day: "2026-12-22", count: 30 },
          { day: "2026-12-14", count: 50 },
        ],
      },
    });
    expect(a.totals).toMatchObject({ revenue: 20000, orders: 2, aov: 10000, visitors: 50, pageviews: 50, productViews: 10, conversion: 0.04 });
    expect(a.previous).toMatchObject({ revenue: 5000, orders: 1, visitors: 50, pageviews: 99 });
    expect(a.daily).toHaveLength(7);
    expect(a.daily.at(-1)).toMatchObject({ day: "2026-12-23", revenue: 12000, visitors: 20 });
    expect(a.funnel).toEqual({ visitors: 50, productViews: 10, addToCart: 3, checkouts: 2, orders: 2 });
    expect(a.topProducts[0]).toMatchObject({ id: "prod_a", name: "Runner", views: 10, addToCart: 3, units: 1, revenue: 12000 });
    expect(a.topProducts[1]).toMatchObject({ id: "prod_b", name: "Archived product", revenue: 8000 });
    expect(a.topPages).toEqual([
      { path: "/", label: "Home page", views: 40 },
      { path: "/products/prod_a", label: "Runner", views: 10 },
    ]);
    expect(a.referrers).toEqual([{ source: "instagram.com", visits: 5 }]);
  });
});
