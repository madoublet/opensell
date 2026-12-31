import type { APIRoute } from "astro";
import { z } from "zod";
import { DISCOUNT_CODE } from "@opensell/data";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

const NewDiscount = z.strictObject({
  code: z.string().regex(DISCOUNT_CODE, "Codes are 3–40 letters, digits, dashes or underscores"),
  percentOff: z.number().gt(0).max(100).optional(),
  amountOff: z.number().int().positive().optional(),
  currency: z.string().length(3).optional(),
  duration: z.enum(["once", "repeating", "forever"]).optional(),
  durationInMonths: z.number().int().positive().max(120).optional(),
  productIds: z.array(z.string().regex(/^prod_\w+$/)).max(50).optional(),
  maxRedemptions: z.number().int().positive().optional(),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
  minimumAmount: z.number().int().positive().optional(),
  firstTimeOnly: z.boolean().optional(),
});

/** Discount codes (Stripe promotion codes; Square has none): GET lists them with the products they can apply to; POST creates one. */
export const GET: APIRoute = async () => {
  const c = await getContext();
  if (!c.commerce) return json({ stripeConfigured: false, discounts: [], products: [] });
  try {
    const [discounts, products, site] = await Promise.all([c.commerce.listDiscounts(), c.storefront.products(), c.storefront.store.getSite()]);
    return json({
      stripeConfigured: true,
      discounts,
      products: products.map((p) => ({ id: p.id, name: p.name })),
      currency: products[0]?.currency ?? site.currency,
      checkoutAllows: site.cart.discountCodes,
    });
  } catch (err) {
    return json({ stripeConfigured: true, discounts: [], products: [], error: errorMessage(err) });
  }
};

export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  if (!c.commerce) return json({ error: "Connect your payment provider first (Settings → Keys)" }, 400);
  try {
    return json(await c.commerce.createDiscount(NewDiscount.parse(await request.json())));
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
