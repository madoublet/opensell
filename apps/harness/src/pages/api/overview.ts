import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../lib/server.ts";

export const GET: APIRoute = async () => {
  const c = await getContext();
  const unread = await c.inbox.unreadCount();
  if (!c.commerce) return json({ stripeConfigured: false, unread });

  try {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const [products, todaysOrders] = await Promise.all([
      c.commerce.listProducts(),
      c.commerce.listOrders({ since: startOfDay, limit: 100 }),
    ]);
    return json({
      stripeConfigured: true,
      unread,
      productCount: products.length,
      ordersToday: todaysOrders.length,
      revenueToday: todaysOrders.reduce((sum, o) => sum + o.amountTotal, 0),
      currency: todaysOrders[0]?.currency ?? products[0]?.currency ?? "usd",
    });
  } catch (err) {
    return json({ stripeConfigured: true, unread, error: errorMessage(err) });
  }
};
