import type { APIRoute } from "astro";
import { getContext, json } from "../../../lib/server.ts";

/** Every recorded change, newest first. */
export const GET: APIRoute = async () => {
  const c = await getContext();
  if (!c.history) return json({ available: false, checkpoints: [] });
  return json({ available: true, checkpoints: await c.history.list() });
};
