import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../../lib/server.ts";

export const PATCH: APIRoute = async ({ params, request }) => {
  const { apps } = await getContext();
  try {
    return json({ record: await apps.updateRecord(params.slug!, params.id!, await request.json()) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  const { apps } = await getContext();
  try {
    await apps.deleteRecord(params.slug!, params.id!);
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
