import type { APIRoute } from "astro";
import { MAX_PRODUCT_FEATURES, MAX_PRODUCT_IMAGES } from "@opensell/data";
import { toCatalog } from "@opensell/site";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

export const GET: APIRoute = async () => {
  const c = await getContext();
  if (!c.commerce) return json({ stripeConfigured: false, products: [] });
  try {
    const products = await c.commerce.listProducts();
    // Each listed product's page on the website (the live site once published, else the preview), with the storefront's own slugs.
    const base = c.storefront.liveUrl ?? "/site";
    const pages = new Map(toCatalog(products, "usd").map((p) => [p.id, `${base}/products/${p.slug}`]));
    return json({ stripeConfigured: true, live: Boolean(c.storefront.liveUrl), products: products.map((p) => ({ ...p, pageUrl: pages.get(p.id) ?? null })) });
  } catch (err) {
    return json({ stripeConfigured: true, products: [], error: errorMessage(err) });
  }
};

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

const NewProductInput = z.object({
  ...Extras,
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
