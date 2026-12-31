import type { APIRoute } from "astro";
import { getContext, json } from "../../lib/server.ts";
import { storeReport } from "../../lib/store-analytics.ts";

/** The Home dashboard for the last `days` (7, 30 or 90; default 30). */
export const GET: APIRoute = async ({ url }) => {
  const days = [7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
  return json(await storeReport(await getContext(), days));
};
