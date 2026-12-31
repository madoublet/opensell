import type { APIRoute } from "astro";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../lib/server.ts";
import { createWidget } from "../../../lib/turnstile.ts";

const Body = z.object({
  enabled: z.boolean(),
  // Your own widget's keys (from Cloudflare → Turnstile), when Open Sell can't create one.
  siteKey: z.string().trim().min(10).max(100).optional(),
  secret: z.string().trim().min(10).max(200).optional(),
});

/**
 * Spam protection for website forms with Cloudflare Turnstile. Turning it on creates a widget for
 * the live site's address (or uses the keys given); the secret stays with the publish settings.
 * The site republishes so pages and the Worker agree.
 */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  const { store, publisher } = c.storefront;
  try {
    const body = Body.parse(await request.json());
    const site = await store.getSite();
    const target = await publisher.target();
    let siteKey = site.turnstile.siteKey;
    if (body.siteKey && body.secret) {
      if (!target) throw new Error("Publish your website once first");
      siteKey = body.siteKey;
      await publisher.saveTarget({ ...target, turnstileSecret: body.secret, turnstileManaged: false });
    } else if (body.enabled && (!siteKey || !target?.turnstileSecret)) {
      if (!target?.url || !c.storefront.liveUrl) throw new Error("Publish your website once first, so Turnstile knows its address");
      const widget = await createWidget(c.env, `${site.title} (Open Sell)`, [new URL(c.storefront.liveUrl).hostname]);
      siteKey = widget.siteKey;
      await publisher.saveTarget({ ...target, turnstileSecret: widget.secret, turnstileManaged: true });
    }
    const checkpointId = await c.history.begin({ label: body.enabled ? "Turned on spam protection" : "Turned off spam protection", source: "settings" });
    await store.saveSite({ ...(await store.getSite()), turnstile: { enabled: body.enabled, siteKey } });
    await c.history.finish(checkpointId);
    return json({ ok: true, enabled: body.enabled });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
