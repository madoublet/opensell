// Added by Open Sell: turns the cart into a Stripe Checkout Session.
import type { APIRoute } from "astro";
import { createCheckout, type CartLine } from "../../../lib/opensell/stripe";

export const prerender = false;

export const POST: APIRoute = async ({ request, url }) => {
  try {
    const body = (await request.json()) as { items?: CartLine[]; returnTo?: string };
    const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    const returnTo = body.returnTo?.startsWith("/") ? body.returnTo : "/";
    const checkoutUrl = await createCheckout(items, url.origin, `${url.origin}${returnTo}`);
    return Response.json({ url: checkoutUrl });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
};
