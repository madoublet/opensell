import type { APIRoute } from "astro";
import { optimizeImage } from "../../../lib/media.ts";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/**
 * Uploads a product photo (multipart "file") into the website's media and returns the URL it
 * has on the live site, for the provider's product (Stripe keeps the URL; Square copies the image). Saving
 * the product republishes the site, which puts the photo online.
 */
export const POST: APIRoute = async ({ request }) => {
  const { storefront } = await getContext();
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) throw new Error("Choose an image to upload");
    if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type)) throw new Error("Use a PNG, JPEG, WebP, AVIF or GIF image");
    if (file.size > 15 * 1024 * 1024) throw new Error("Images must be under 15 MB");
    const web = await optimizeImage(new Uint8Array(await file.arrayBuffer()), file.name || "product.jpg");
    const src = await storefront.store.addMedia(web.data, web.filename);
    if (!storefront.liveUrl) return json({ url: `/site${src}`, warning: "Publish your website first: your payment provider and shoppers can only see photos once the site is live." });
    return json({ url: `${storefront.liveUrl}${src}` });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
