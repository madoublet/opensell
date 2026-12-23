import type { APIRoute } from "astro";
import { orderToInboxItem } from "@opensell/data";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** Stripe webhook for self-hosted instances Stripe can reach. Local instances rely on polling instead. */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  if (!c.commerce) return json({ error: "Stripe is not configured" }, 503);
  const signature = request.headers.get("stripe-signature");
  if (!signature) return json({ error: "missing signature" }, 400);

  try {
    const order = await c.commerce.parseOrderWebhook(await request.text(), signature);
    if (order) await c.inbox.add(orderToInboxItem(c.commerce.name, order));
    return json({ received: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
