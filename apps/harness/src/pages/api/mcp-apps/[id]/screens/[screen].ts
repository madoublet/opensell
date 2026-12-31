import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../../lib/server.ts";
import { statusFor } from "../../_shared.ts";

/** A screen's MCP Apps UI (HTML and the CSP domains it declared) plus the tool result that opens it. */
export const GET: APIRoute = async ({ params }) => {
  const c = await getContext();
  try {
    return json(await c.mcpApps.host.openScreen(params.id!, params.screen!));
  } catch (e) {
    return json({ error: errorMessage(e) }, statusFor(e));
  }
};
