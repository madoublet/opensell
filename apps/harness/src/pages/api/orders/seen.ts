import type { APIRoute } from "astro";
import { getContext, json } from "../../../lib/server.ts";

/** Clears the "new" badge once the merchant has looked at Orders. */
export const POST: APIRoute = async () => {
  const c = await getContext();
  await c.inbox.markAllRead("order");
  return json({ ok: true });
};
