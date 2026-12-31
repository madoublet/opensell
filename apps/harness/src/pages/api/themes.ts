import type { APIRoute } from "astro";
import { THEMES } from "@opensell/site";
import { errorMessage, getContext, json } from "../../lib/server.ts";
import { fontName, themePreview } from "../../lib/theme-preview.ts";

/**
 * The site's themes, which one is active, and the store's own name and products so the
 * previews show the merchant's real catalogue.
 */
export const GET: APIRoute = async () => {
  const c = await getContext();
  const site = await c.storefront.store.getSite();
  const store: { name: string | null; hero: string | null; products: { name: string; price: string | null; image: string | null }[] } = { name: site.title, hero: null, products: [] };
  const home = await c.storefront.store.getPage("home");
  const promo = home?.sections.find((s) => s.type === "promo" && s.image);
  if (promo && "image" in promo && promo.image) store.hero = promo.image.src.startsWith("/") ? `/site${promo.image.src}` : promo.image.src;
  try {
    const products = (await c.storefront.products()).filter((p) => p.unitAmount != null);
    products.sort((a, b) => Number(b.images.length > 0) - Number(a.images.length > 0)); // photos first
    store.products = products.slice(0, 3).map((p) => ({
      name: p.name,
      price: p.unitAmount == null ? null : new Intl.NumberFormat("en-US", { style: "currency", currency: (p.currency ?? "usd").toUpperCase() }).format(p.unitAmount / 100),
      image: p.images[0] ?? null,
    }));
  } catch {}
  const themes = THEMES.map((t) => ({ id: t.id, name: t.name, description: t.description, fonts: { body: { name: fontName(t.fonts.body) }, display: { name: fontName(t.fonts.display) } }, preview: themePreview(t), google: t.fonts.google }));
  return json({ themes, current: site.theme, managed: true, siteUrl: "/site", store });
};

/** Switches the site's theme: { id }. One checkpoint, so it can be undone. */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  try {
    const { id } = (await request.json()) as { id?: string };
    const theme = THEMES.find((t) => t.id === id);
    if (!theme) throw new Error("Unknown theme");
    const checkpointId = await c.history.begin({ label: `Switched to the ${theme.name} theme`, source: "settings" });
    await c.storefront.store.saveSite({ ...(await c.storefront.store.getSite()), theme: theme.id });
    await c.history.finish(checkpointId);
    return json({ ok: true, theme: { id: theme.id, name: theme.name } });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
