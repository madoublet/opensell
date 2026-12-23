import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../../lib/server.ts";

export const POST: APIRoute = async ({ params, request }) => {
  const { apps } = await getContext();
  try {
    return json({ record: await apps.createRecord(params.slug!, await request.json()) }, 201);
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
