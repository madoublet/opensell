import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";
import { statusFor } from "../_shared.ts";

/** A one-time link to the app's own site, with a 60-second signed token. */
export const POST: APIRoute = async ({ params }) => {
  const c = await getContext();
  try {
    return json({ url: await c.mcpApps.host.launchUrl(params.id!) });
  } catch (e) {
    return json({ error: errorMessage(e) }, statusFor(e));
  }
};
