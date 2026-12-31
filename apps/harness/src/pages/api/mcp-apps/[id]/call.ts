import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";
import { statusFor } from "../_shared.ts";

/**
 * The screen bridge: a tools/call from one of this app's screens. It can only reach this app's
 * own tools, and goes through the same policy gate as everything else (origin "screen").
 */
export const POST: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  const { name, arguments: args } = (await request.json()) as { name?: string; arguments?: Record<string, unknown> };
  if (!name) return json({ error: "Missing the tool" }, 400);
  try {
    const result = await c.mcpApps.host.callTool(params.id!, name, args ?? {}, "screen");
    if ("needsApproval" in result) return json({ error: "That needs approval" }, 400);
    return json({ result });
  } catch (e) {
    return json({ error: errorMessage(e) }, statusFor(e));
  }
};
