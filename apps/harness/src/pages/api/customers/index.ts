import type { APIRoute } from "astro";
import { groupCustomers, type Totals } from "../../../lib/customers.ts";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/**
 * Customers from Stripe, combined into people by email (Stripe creates a customer per
 * checkout, so one person can have many records). Newest first; `?q=` searches name or
 * email; `?after=` continues from the last record id of the previous page. Orders and
 * spend are totalled from the most recent 100 orders.
 */
export const GET: APIRoute = async ({ url }) => {
  const { commerce } = await getContext();
  if (!commerce) return json({ configured: false, people: [], hasMore: false });
  try {
    const query = url.searchParams.get("q") ?? undefined;
    const [page, orders] = await Promise.all([
      commerce.listCustomers({ query, startingAfter: url.searchParams.get("after") ?? undefined, limit: 100 }),
      commerce.listOrders({ limit: 100 }),
    ]);
    const totals = new Map<string, Totals>();
    for (const o of orders) {
      if (!o.customerId) continue;
      const t = totals.get(o.customerId) ?? { orders: 0, spent: 0, currency: o.currency };
      t.orders++;
      t.spent += o.amountTotal;
      totals.set(o.customerId, t);
    }
    return json({
      configured: true,
      hasMore: page.hasMore,
      lastId: page.customers.at(-1)?.id ?? null,
      people: groupCustomers(page.customers, totals),
    });
  } catch (err) {
    return json({ error: errorMessage(err) }, 500);
  }
};
