import type { APIRoute } from "astro";
import { setFavicon } from "../../../lib/favicon.ts";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** The browser-tab icon: multipart { file } sets it (any image; a square one works best); DELETE goes back to the store's initial. */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || !file.type.startsWith("image/")) return json({ error: "Choose an image file" }, 400);
    if (file.size > 5_000_000) return json({ error: "Keep the icon under 5 MB" }, 400);
    const checkpointId = await c.history.begin({ label: "Changed the browser icon", source: "settings" });
    const favicon = await setFavicon(c.storefront.store, new Uint8Array(await file.arrayBuffer()));
    await c.history.finish(checkpointId);
    return json({ ok: true, url: `/site${favicon.icon}` });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};

export const DELETE: APIRoute = async () => {
  const c = await getContext();
  try {
    const checkpointId = await c.history.begin({ label: "Removed the browser icon", source: "settings" });
    await c.storefront.store.saveSite({ ...(await c.storefront.store.getSite()), favicon: null });
    await c.history.finish(checkpointId);
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
