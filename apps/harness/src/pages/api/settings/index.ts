import type { APIRoute } from "astro";
import { BrandSettingsPatchSchema, CartSettingsPatchSchema } from "@opensell/data";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../lib/server.ts";
import { currentTheme, listThemes } from "../../../lib/themes.ts";

/** Everything on the Settings page: store details, brand colours over the theme, and the cart. */
export const GET: APIRoute = async () => {
  const c = await getContext();
  let store: { title: string | null; tagline: string | null } = { title: null, tagline: null };
  try {
    if (await c.content.isReachable()) store = await c.content.getSettings();
  } catch {}
  const [current, brand, cart] = await Promise.all([
    c.siteConfig ? currentTheme(c.siteConfig).catch(() => null) : null,
    c.brand?.get().catch(() => null) ?? null,
    c.cart?.get().catch(() => null) ?? null,
  ]);
  const theme = listThemes(c.themesDir).find((t) => t.id === current) ?? null;
  return json({
    managed: c.site !== null,
    store,
    brand,
    cart,
    theme: theme ? { id: theme.id, name: theme.name, preview: theme.preview } : null, // shows what "theme default" means
  });
};

const Patch = z.object({
  store: z.object({ title: z.string().min(1).optional(), tagline: z.string().optional() }).optional(),
  brand: BrandSettingsPatchSchema.optional(),
  cart: CartSettingsPatchSchema.optional(),
});

/** Saves any section: { store?, brand?, cart? }. */
export const PATCH: APIRoute = async ({ request }) => {
  const c = await getContext();
  try {
    const patch = Patch.parse(await request.json());
    const checkpointId = await c.history?.begin({ label: "Saved settings", source: "settings" });
    if (patch.store) await c.content.updateSettings(patch.store);
    if (patch.brand) {
      if (!c.brand) throw new Error("Brand settings need the site Open Sell runs");
      await c.brand.update(patch.brand);
    }
    if (patch.cart) {
      if (!c.cart) throw new Error("Cart settings need the site Open Sell runs");
      await c.cart.update(patch.cart);
    }
    await c.history?.finish(checkpointId ?? null);
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
