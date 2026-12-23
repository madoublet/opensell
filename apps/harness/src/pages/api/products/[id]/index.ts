import type { APIRoute } from "astro";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";

const ProductUpdateInput = z.object({
  name: z.string().trim().min(1, "Name is required").optional(),
  description: z.string().trim().optional(),
  unitAmount: z.number().int().positive("Price must be more than zero").optional(),
  active: z.boolean().optional(),
  interval: z.enum(["day", "week", "month", "year"]).nullable().optional(), // null = one-time
});

export const PATCH: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  if (!c.commerce) return json({ error: "Stripe is not connected" }, 503);
  try {
    return json({ product: await c.commerce.updateProduct(params.id!, ProductUpdateInput.parse(await request.json())) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
