// Added by Open Sell: product details for the cart drawer.
import type { APIRoute } from "astro";
import { getProducts } from "../../../lib/opensell/stripe";

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
  try {
    const products = (await getProducts(ids)).map(({ priceId: _, ...p }) => p);
    return Response.json({ products });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
};
