import type { APIRoute } from "astro";
import { MAX_PRODUCT_FEATURES, MAX_PRODUCT_IMAGES } from "@opensell/data";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";

const Option = z.object({ name: z.string().trim().min(1).max(30), values: z.array(z.string().trim().min(1).max(40)).min(1).max(30) });
const Variant = z.object({
  options: z.record(z.string(), z.string()),
  unitAmount: z.number().int().nonnegative(),
  image: z.url().nullable().optional(),
  stock: z.number().int().min(0).nullable().optional(),
});
const Extras = {
  images: z.array(z.url()).max(MAX_PRODUCT_IMAGES).optional(),
  features: z.array(z.string().trim().min(1).max(80)).max(MAX_PRODUCT_FEATURES).optional(),
  shippable: z.boolean().optional(),
  trackInventory: z.boolean().optional(),
  stock: z.number().int().min(0).nullable().optional(),
  options: z.array(Option).max(3).optional(),
  variants: z.array(Variant).max(100).optional(),
};

const ProductUpdateInput = z.object({
  ...Extras,
  name: z.string().trim().min(1, "Name is required").optional(),
  description: z.string().trim().optional(),
  unitAmount: z.number().int().positive("Price must be more than zero").optional(),
  active: z.boolean().optional(),
  interval: z.enum(["day", "week", "month", "year"]).nullable().optional(), // null = one-time
});

export const PATCH: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  if (!c.commerce) return json({ error: "No payment provider is connected" }, 503);
  try {
    return json({ product: await c.commerce.updateProduct(params.id!, ProductUpdateInput.parse(await request.json())) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
