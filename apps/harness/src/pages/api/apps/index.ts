import type { APIRoute } from "astro";
import { getContext, json } from "../../../lib/server.ts";

export const GET: APIRoute = async () => {
  const { apps } = await getContext();
  return json({ apps: await apps.list() });
};
