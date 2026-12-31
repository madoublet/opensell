import type { APIRoute } from "astro";
import { getContext, json } from "../../../../lib/server.ts";

/** { approve }: the merchant's answer to an app action the assistant asked for. */
export const POST: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  const { approve } = (await request.json()) as { approve?: boolean };
  const decided = c.mcpApps.host.decide(params.approvalId!, approve === true);
  if (!decided) return json({ error: "That request has expired. Ask the assistant again." }, 404);
  return json({ ok: true, approved: approve === true });
};
