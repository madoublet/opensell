import type { APIRoute } from "astro";
import { CodeFiles } from "../../../lib/code-files.ts";
import { getContext, json } from "../../../lib/server.ts";

/** The website's files for the Code editor, and the JSON Schemas it checks them against. */
export const GET: APIRoute = async () => {
  const files = new CodeFiles((await getContext()).storefront.store);
  return json({ files: await files.list(), schemas: files.schemas() });
};
