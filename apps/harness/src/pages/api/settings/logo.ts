import type { APIRoute } from "astro";
import { agentTools, errorMessage, getContext, json } from "../../../lib/server.ts";

/**
 * The site logo. JSON { prompt, storeName? } has the Designer create one (same tool the agent
 * uses, so the cost is recorded); multipart { file } uploads one; DELETE removes it.
 */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  try {
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      const file = (await request.formData()).get("file");
      if (!(file instanceof File) || !file.type.startsWith("image/")) return json({ error: "Choose an image file" }, 400);
      if (file.size > 5_000_000) return json({ error: "Keep the logo under 5 MB" }, 400);
      const { title } = await c.content.getSettings();
      const alt = `${title ?? "Store"} logo`;
      const uploaded = await c.content.uploadImage({ data: new Uint8Array(await file.arrayBuffer()), filename: file.name, mimeType: file.type, alt });
      await c.content.updateSettings({ logo: { mediaId: uploaded.id, alt } });
      return json({ ok: true, url: uploaded.url });
    }

    const { prompt } = (await request.json()) as { prompt?: string };
    if (!prompt?.trim()) return json({ error: "Describe the logo you want" }, 400);
    const tool = agentTools(c, "").find((t) => t.name === "generate_image");
    if (!tool) return json({ error: "The Designer isn't set up (IMAGE_MODEL)" }, 400);
    const { title } = await c.content.getSettings();
    const usage: Promise<void>[] = [];
    const input = tool.input.parse({ description: prompt.trim(), purpose: "logo", alt: `${title ?? "Store"} logo`, use_as_logo: true });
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
  const c = await getContext();
  try {
    await c.content.updateSettings({ logo: null });
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
