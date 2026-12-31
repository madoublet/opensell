import type { APIRoute } from "astro";
import { REVIEWS_APP } from "@opensell/site";
import { APPROVALS } from "../../../lib/reviews.ts";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** Approve or reject a review (PATCH { approval }), or delete it. The live site updates by itself. */
export const PATCH: APIRoute = async ({ params, request }) => {
  const { approval } = (await request.json().catch(() => ({}))) as { approval?: string };
  if (!APPROVALS.includes(approval as (typeof APPROVALS)[number])) return json({ error: "approval must be Pending, Approved or Rejected" }, 400);
  try {
    await (await getContext()).apps.updateRecord(REVIEWS_APP, params.id!, { approval });
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  try {
    await (await getContext()).apps.deleteRecord(REVIEWS_APP, params.id!);
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
