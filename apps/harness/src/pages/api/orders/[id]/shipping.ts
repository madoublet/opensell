import type { APIRoute } from "astro";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";

const Body = z.object({
  shipped: z.boolean(),
  trackingUrl: z.union([z.literal(""), z.string().trim().regex(/^https:\/\/\S+$/, "Tracking links must start with https://")]).optional(),
});

/** Marks an order shipped (with an optional tracking link) or not; shoppers see it on "find your order". */
export const POST: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  if (!c.commerce) return json({ error: "No payment provider is connected" }, 400);
  try {
    const body = Body.parse(await request.json());
    const order = await c.commerce.setOrderShipping(params.id!, body.shipped ? { trackingUrl: body.trackingUrl || null } : null);
    return json({ ok: true, order });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
