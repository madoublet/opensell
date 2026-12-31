import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../lib/server.ts";
import { appSummary, statusFor } from "./_shared.ts";

/** { url, manifestHash }: installs the app the merchant approved (the hash is the consent they saw). */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  const { url, manifestHash } = (await request.json()) as { url?: string; manifestHash?: string };
  if (!url || !manifestHash) return json({ error: "Missing the app or its approval" }, 400);
  try {
    return json({ app: appSummary(await c.mcpApps.host.install(url, manifestHash)) });
  } catch (e) {
    return json({ error: errorMessage(e) }, statusFor(e));
  }
};
