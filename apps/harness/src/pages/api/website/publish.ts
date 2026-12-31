import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** Publishing status (GET) and publish now (POST). */
export const GET: APIRoute = async () => json(await (await getContext()).storefront.publishStatus());

/** Body (optional): { provider } — where to publish the first time ("cloudflare", "aws", …). */
export const POST: APIRoute = async ({ request }) => {
  const { storefront } = await getContext();
  const body = (await request.json().catch(() => ({}))) as { provider?: unknown };
  try {
    return json({ ok: true, ...(await storefront.publish(typeof body.provider === "string" ? body.provider : undefined)) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 500);
  }
};
