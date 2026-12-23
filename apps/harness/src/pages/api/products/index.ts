import type { APIRoute } from "astro";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

export const GET: APIRoute = async () => {
  const c = await getContext();
  if (!c.commerce) return json({ stripeConfigured: false, products: [] });
  try {
    return json({ stripeConfigured: true, products: await c.commerce.listProducts() });
  } catch (err) {
    return json({ stripeConfigured: true, products: [], error: errorMessage(err) });
  }
};

const NewProductInput = z.object({
  name: z.string().trim().min(1, "Name is required"),
  description: z.string().trim().optional(),
  unitAmount: z.number().int().positive("Price must be more than zero"),
  currency: z.string().length(3).default("usd"),
  interval: z.enum(["day", "week", "month", "year"]).optional(),
});

export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  if (!c.commerce) return json({ error: "Stripe is not connected" }, 503);
  try {
    const input = NewProductInput.parse(await request.json());
    return json({ product: await c.commerce.createProduct({ ...input, currency: input.currency.toLowerCase() }) }, 201);
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
