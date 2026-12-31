import type { APIRoute } from "astro";
import { REVIEWS_APP } from "@opensell/site";
import { getContext, json } from "../../../lib/server.ts";

/** Built-in reviews for the Reviews screen: every review (with the reviewer's email, for you only) and product names. */
export const GET: APIRoute = async () => {
  const c = await getContext();
  const site = await c.storefront.store.getSite();
  const app = await c.apps.get(REVIEWS_APP);
  if (!site.reviews.enabled || !app) return json({ enabled: site.reviews.enabled, moderate: site.reviews.moderate, pending: 0, reviews: [] });
  const [records, products] = await Promise.all([c.apps.listRecords(REVIEWS_APP, { limit: 500 }), c.storefront.products().catch(() => [])]);
  const names = new Map(products.map((p) => [p.id, p.name]));
  const reviews = records.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    name: String(r.values.name ?? ""),
    email: String(r.values.email ?? ""),
    product: names.get(String(r.values.product)) ?? "A product that's no longer for sale",
    rating: Number(r.values.rating ?? 0),
    title: String(r.values.title ?? ""),
    body: String(r.values.body ?? ""),
    approval: String(r.values.approval ?? "Pending"),
  }));
  return json({ enabled: true, moderate: site.reviews.moderate, pending: reviews.filter((r) => r.approval === "Pending").length, reviews });
};
