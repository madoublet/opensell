import type { APIRoute } from "astro";
import { syncOrders } from "@opensell/data";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

const PAGE = 25;

/**
 * Orders, read live from the payment provider (the system of record), newest first. Open Sell only keeps
 * which orders the merchant has already seen, so new ones can be highlighted.
 */
export const GET: APIRoute = async ({ url }) => {
  const c = await getContext();
  if (!c.commerce) return json({ stripeConfigured: false, orders: [] });
  const cursor = url.searchParams.get("after") ?? undefined;
  try {
    if (!cursor) await syncOrders(c.commerce, c.inbox); // records any orders webhooks couldn't deliver
    const [orders, unseen] = await Promise.all([
      c.commerce.listOrders({ limit: PAGE, startingAfter: cursor }),
      c.inbox.unreadExternalIds(c.commerce.name),
    ]);

    let summary = null;
    if (!cursor) {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const recent = await c.commerce.listOrders({ since: new Date(Date.now() - 30 * 86_400_000), limit: 100 });
      const paid = recent.filter((o) => o.paymentStatus === "paid");
      const today = paid.filter((o) => o.createdAt >= startOfDay);
      summary = {
        currency: recent[0]?.currency ?? "usd",
        today: { count: today.length, revenue: today.reduce((n, o) => n + o.amountTotal, 0) },
        last30: { count: paid.length, revenue: paid.reduce((n, o) => n + o.amountTotal, 0), capped: recent.length === 100 },
      };
    }

    return json({
      stripeConfigured: true,
      orders: orders.map((o) => ({ ...o, isNew: unseen.has(o.id) })),
      next: orders.length === PAGE ? orders[orders.length - 1]!.id : null,
      summary,
    });
  } catch (err) {
    return json({ stripeConfigured: true, orders: [], error: errorMessage(err) }, 500);
  }
};
