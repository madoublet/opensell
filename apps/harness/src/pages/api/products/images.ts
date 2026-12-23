import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/**
 * Uploads a product photo (multipart "file") to the website's media library and returns its
 * public URL, which can go on the Stripe product (Stripe stores image URLs, not files).
 */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) throw new Error("Choose an image to upload");
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Use a PNG, JPEG, WebP or GIF image");
    if (file.size > 10 * 1024 * 1024) throw new Error("Images must be under 10 MB");
    const uploaded = await c.content.uploadImage({ data: new Uint8Array(await file.arrayBuffer()), filename: file.name || "product.jpg", mimeType: file.type, alt: "" });
    if (uploaded.url.startsWith("http://localhost") || uploaded.url.startsWith("http://127.")) {
      // Still saved, but Stripe Checkout and shoppers elsewhere can't load it.
      return json({ url: uploaded.url, warning: "This photo is on your local site, so it won't show in Stripe Checkout until your store is live." });
    }
    return json({ url: uploaded.url });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
