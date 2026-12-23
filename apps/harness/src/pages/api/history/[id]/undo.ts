import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";

/** Puts the site back to how it was before this change. Returns the undo's own checkpoint (undo it to redo). */
export const POST: APIRoute = async ({ params }) => {
  const c = await getContext();
  if (!c.history) return json({ error: "History is available for the site Open Sell runs" }, 400);
  try {
    return json({ ok: true, checkpoint: await c.history.undo(params.id!) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
