import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** Turns a discount code off or back on: PATCH { active }. */
export const PATCH: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  const { active } = (await request.json().catch(() => ({}))) as { active?: unknown };
  if (!c.commerce || typeof active !== "boolean") return json({ error: "active (true or false) is required" }, 400);
  try {
    return json(await c.commerce.setDiscountActive(params.id!, active));
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
