import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../lib/server.ts";
import { appSummary, statusFor } from "./_shared.ts";

/** Installed apps. */
export const GET: APIRoute = async () => {
  const c = await getContext();
  return json({ apps: (await c.mcpApps.host.list()).map(appSummary), allowLocal: c.env.OPENSELL_APPS_ALLOW_LOCAL === "1" });
};

/** { url }: fetches, verifies and inspects an app, and returns the consent to show. Nothing is installed. */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  const { url } = (await request.json()) as { url?: string };
  if (!url?.trim()) return json({ error: "Paste the app's address" }, 400);
  try {
    return json({ consent: await c.mcpApps.host.preview(url.trim()) });
  } catch (e) {
    return json({ error: errorMessage(e) }, statusFor(e));
  }
};
