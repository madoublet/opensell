import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";
import { appSummary, statusFor } from "../_shared.ts";

/** Checks the app for updates now (normally daily). */
export const POST: APIRoute = async ({ params }) => {
  const c = await getContext();
  try {
    return json({ app: appSummary(await c.mcpApps.host.recheck(params.id!)) });
  } catch (e) {
    return json({ error: errorMessage(e) }, statusFor(e));
  }
};
