import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";

/** Creates (or reuses) a hosted checkout link for the product. */
export const POST: APIRoute = async ({ params }) => {
  const c = await getContext();
  if (!c.commerce) return json({ error: "No payment provider is connected" }, 503);
  try {
    return json({ url: await c.commerce.createCheckoutLink(params.id!) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
