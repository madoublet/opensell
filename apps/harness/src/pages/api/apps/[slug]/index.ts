import type { APIRoute } from "astro";
import { customerFields } from "@opensell/data";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";

/**
 * An app's definition plus its records, everything its view needs. `?archived=1` returns the
 * archived records instead. `canAddCustomers` says whether records can become customers
 * (the app has an email field and a commerce provider is set up).
 */
export const GET: APIRoute = async ({ params, url }) => {
  const { apps, commerce } = await getContext();
  const app = await apps.get(params.slug!);
  if (!app) return json({ error: "Not found" }, 404);
  try {
    const archived = url.searchParams.get("archived") === "1";
    const [records, archivedIds] = await Promise.all([
      apps.listRecords(app.slug, { archived }),
      apps.matchingIds(app.slug, { archived: true }),
    ]);
    return json({ app, records, archivedCount: archivedIds.length, canAddCustomers: Boolean(commerce && customerFields(app).email) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 500);
  }
};
