import type { APIRoute } from "astro";
import { optimizeImage } from "../../../lib/media.ts";
import { agentTools, errorMessage, getContext, json } from "../../../lib/server.ts";

/**
 * The site logo. Multipart { file } uploads one; JSON { prompt } has the Designer create one
 * (same tool the agent uses, so the cost is recorded); DELETE removes it.
 */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  const store = c.storefront.store;
  try {
    const site = await store.getSite();
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      const file = (await request.formData()).get("file");
      if (!(file instanceof File) || !file.type.startsWith("image/")) return json({ error: "Choose an image file" }, 400);
      if (file.size > 5_000_000) return json({ error: "Keep the logo under 5 MB" }, 400);
      const web = await optimizeImage(new Uint8Array(await file.arrayBuffer()), file.name || "logo.png");
      const src = await store.addMedia(web.data, web.filename);
      await store.saveSite({ ...site, logo: { src, alt: `${site.title} logo` } });
      return json({ ok: true, url: `/site${src}` });
    }

    const { prompt } = (await request.json()) as { prompt?: string };
    if (!prompt?.trim()) return json({ error: "Describe the logo you want" }, 400);
    const tool = (await agentTools(c, "")).find((t) => t.name === "generate_image");
    if (!tool) return json({ error: "The Designer isn't set up (IMAGE_MODEL)" }, 400);
    const usage: Promise<void>[] = [];
    const input = tool.input.parse({ description: prompt.trim(), purpose: "logo", alt: `${site.title} logo`, use_as_logo: true });
    const result = (await tool.run(input, {
      emit: (e) => {
        if (e.type === "usage") usage.push(c.usage.record({ sessionId: "settings", provider: c.specialists.designer?.name ?? "openrouter", ...e.usage, agent: "designer" }));
      },
    })) as { url: string };
    await Promise.all(usage);
    return json({ ok: true, url: result.url });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};

export const DELETE: APIRoute = async () => {
  const { storefront } = await getContext();
  try {
    await storefront.store.saveSite({ ...(await storefront.store.getSite()), logo: null });
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
