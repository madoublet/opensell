import type { APIRoute } from "astro";
import { BrandSettingsPatchSchema, CartSettingsPatchSchema } from "@storerig/data";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../lib/server.ts";
import { listThemes } from "../../../lib/themes.ts";

/** Everything on the Settings page: store details, brand colours over the theme, and the cart. */
export const GET: APIRoute = async () => {
  const c = await getContext();
  let store: { title: string | null; tagline: string | null } = { title: null, tagline: null };
  try {
    if (await c.content.isReachable()) store = await c.content.getSettings();
  } catch {}
  const current = c.site?.currentTheme();
  const theme = listThemes(c.themesDir).find((t) => t.id === current) ?? null;
  return json({
    managed: c.site !== null,
    store,
    brand: c.brand?.get() ?? null,
    cart: c.cart?.get() ?? null,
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
    if (patch.store) await c.content.updateSettings(patch.store);
    if (patch.brand) {
      if (!c.brand) throw new Error("Brand settings need the site StoreRig runs");
      c.brand.update(patch.brand);
    }
    if (patch.cart) {
      if (!c.cart) throw new Error("Cart settings need the site StoreRig runs");
      c.cart.update(patch.cart);
    }
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
