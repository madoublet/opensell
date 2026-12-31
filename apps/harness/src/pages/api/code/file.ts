import type { APIRoute } from "astro";
import { CodeConflictError, CodeFiles, CodeInvalidError } from "../../../lib/code-files.ts";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/**
 * One file of the website (see lib/code-files.ts):
 *   GET    ?path=…                         its content and version
 *   PUT    { path, content, version }      save (409 if it changed meanwhile, 422 if invalid)
 *   POST   { path }                        create a page
 *   DELETE ?path=…                         delete a page or custom section
 * Every change is a History checkpoint, so it can be undone, and republishes the live site.
 */
const failure = (err: unknown) => json({ error: errorMessage(err) }, err instanceof CodeConflictError ? 409 : err instanceof CodeInvalidError ? 422 : 500);

async function change<T>(label: string, run: (files: CodeFiles) => Promise<T>): Promise<Response> {
  const c = await getContext();
  const checkpoint = await c.history.begin({ label, source: "code" });
  try {
    return json(await run(new CodeFiles(c.storefront.store)));
  } catch (err) {
    return failure(err);
  } finally {
    await c.history.finish(checkpoint);
  }
}

export const GET: APIRoute = async ({ url }) => {
  try {
    return json(await new CodeFiles((await getContext()).storefront.store).read(url.searchParams.get("path") ?? ""));
  } catch (err) {
    return failure(err);
  }
};

export const PUT: APIRoute = async ({ request }) => {
  const body = (await request.json().catch(() => ({}))) as { path?: unknown; content?: unknown; version?: unknown };
  if (typeof body.path !== "string" || typeof body.content !== "string") return json({ error: "path and content are required" }, 400);
  if (body.content.length > 1_000_000) return json({ error: "That file is too big" }, 413);
  return change(`Edited ${body.path} in Code`, (f) => f.write(body.path as string, body.content as string, typeof body.version === "string" ? body.version : null));
};

export const POST: APIRoute = async ({ request }) => {
  const body = (await request.json().catch(() => ({}))) as { path?: unknown };
  if (typeof body.path !== "string") return json({ error: "path is required" }, 400);
  return change(`Created ${body.path} in Code`, (f) => f.create(body.path as string));
};

export const DELETE: APIRoute = async ({ url }) => {
  const path = url.searchParams.get("path") ?? "";
  return change(`Deleted ${path} in Code`, async (f) => (await f.remove(path), { ok: true }));
};
