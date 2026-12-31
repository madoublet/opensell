import { getTheme, type SiteStore } from "@opensell/site";
import { makeFavicon } from "./media.ts";

/** Makes an image the site's browser icon (both sizes saved into the site's media). */
export async function setFavicon(store: SiteStore, data: Uint8Array): Promise<{ icon: string; appleTouch: string }> {
  const site = await store.getSite();
  const background = site.brand.background ?? getTheme(site.theme).tokens.bg;
  const made = await makeFavicon(data, background);
  const favicon = { icon: await store.addMedia(made.icon, "favicon-32.png"), appleTouch: await store.addMedia(made.appleTouch, "apple-touch-icon.png") };
  await store.saveSite({ ...(await store.getSite()), favicon });
  return favicon;
}
