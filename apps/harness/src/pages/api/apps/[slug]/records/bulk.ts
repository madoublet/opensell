import type { APIRoute } from "astro";
import { addToCustomers } from "@opensell/data";
import { z } from "zod";
import { errorMessage, getContext, json } from "../../../../../lib/server.ts";

const Body = z.object({
  action: z.enum(["archive", "restore", "customers"]),
  ids: z.array(z.string()).max(1000).optional(), // omit for every record in the current view
});

/** Bulk actions from an app screen: archive, restore, or add to customers. */
export const POST: APIRoute = async ({ params, request }) => {
  const { apps, commerce } = await getContext();
  const slug = params.slug!;
  try {
    const { action, ids } = Body.parse(await request.json());
    if (action === "archive") return json({ changed: await apps.archiveRecords(slug, { ids }) });
    if (action === "restore") return json({ changed: await apps.archiveRecords(slug, { ids }, false) });
    if (!commerce) throw new Error("Connect your payment provider to keep customers");
    const records = (await apps.listRecords(slug, { archived: "all", limit: 5000 })).filter((r) => (ids ? ids.includes(r.id) : !r.archivedAt));
    return json(await addToCustomers({ commerce, apps }, slug, records));
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
