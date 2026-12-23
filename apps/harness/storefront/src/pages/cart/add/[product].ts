// Added by Open Sell: without JavaScript, an "add to cart" link checks out that one product.
import type { APIRoute } from "astro";
import { createCheckout } from "../../../lib/opensell/stripe";

export const prerender = false;

export const GET: APIRoute = async ({ params, url, request }) => {
  const back = request.headers.get("referer") ?? `${url.origin}/`;
  try {
    return Response.redirect(await createCheckout([{ product: params.product!, quantity: 1 }], url.origin, back), 303);
  } catch (err) {
    return new Response(err instanceof Error ? err.message : String(err), { status: 400 });
  }
};
