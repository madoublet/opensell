import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";

/** An app's definition plus its records, everything its view needs. */
export const GET: APIRoute = async ({ params }) => {
  const { apps } = await getContext();
  const app = await apps.get(params.slug!);
  if (!app) return json({ error: "Not found" }, 404);
  try {
    return json({ app, records: await apps.listRecords(app.slug) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 500);
  }
};
