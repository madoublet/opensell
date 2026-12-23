import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../lib/server.ts";
import { applyTheme, currentTheme, listThemes } from "../../lib/themes.ts";

/**
 * Available site themes, which one is active, and the store's own name and imagery so the
 * theme previews show the merchant's real hero photo and products.
 */
export const GET: APIRoute = async () => {
  const c = await getContext();
  const store: { name: string | null; hero: string | null; products: { name: string; price: string | null; image: string | null }[] } = {
    name: null,
    hero: null,
    products: [],
  };
  if (c.site && (await c.content.isReachable())) {
    try {
      store.name = (await c.content.getSettings()).title;
      const hero = (await c.content.getPage("home")).blocks.find((b) => b._type === "marketing_hero");
      // EmDash stores image fields as a media reference (no src); its files are served by storage key.
      const image = hero?.image as { src?: string; meta?: { storageKey?: string } } | undefined;
      const src = image?.src ?? (image?.meta?.storageKey ? `/_emdash/api/media/file/${image.meta.storageKey}` : null);
      if (src) store.hero = new URL(src, c.content.siteUrl).toString();
    } catch {}
  }
  if (c.commerce) {
    try {
      const products = (await c.commerce.listProducts()).filter((p) => p.unitAmount != null);
      products.sort((a, b) => Number(b.images.length > 0) - Number(a.images.length > 0)); // photos first
      store.products = products.slice(0, 3).map((p) => ({
        name: p.name,
        price: p.unitAmount == null ? null : new Intl.NumberFormat("en-US", { style: "currency", currency: (p.currency ?? "usd").toUpperCase() }).format(p.unitAmount / 100),
        image: p.images[0] ?? null,
      }));
    } catch {}
  }
  const current = c.siteConfig ? await currentTheme(c.siteConfig).catch(() => null) : null;
  return json({ themes: listThemes(c.themesDir), current, managed: c.site !== null, siteUrl: c.content.siteUrl, store });
};

/** Switches the site's theme: { id }. Takes effect on the site's next page load. */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  if (!c.siteConfig) return json({ error: "Themes apply to the site Open Sell runs. This Open Sell is connected to an existing site." }, 400);
  try {
    const { id } = (await request.json()) as { id?: string };
    const theme = await applyTheme(c.siteConfig, c.themesDir, String(id));
    return json({ ok: true, theme });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
