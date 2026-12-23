import { timingSafeEqual } from "node:crypto";
import type { APIRoute } from "astro";
import { errorMessage, getContext, json, type StoreContext } from "../../../../lib/server.ts";

/**
 * Called by the managed site's server, never by browsers: it proves itself with the shared
 * secret from the site's .storerig/harness.json. GET returns what's needed to render a form;
 * POST saves a submission into the form's app.
 */
function authorized(c: StoreContext, request: Request): boolean {
  const expected = c.site?.secret();
  const given = request.headers.get("x-storerig-secret");
  if (!expected || !given || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export const GET: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  if (!authorized(c, request)) return json({ error: "Not allowed" }, 401);
  const form = await c.forms.publicForm(params.id!);
  return form ? json(form) : json({ error: "This form doesn't exist" }, 404);
};

export const POST: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  if (!authorized(c, request)) return json({ error: "Not allowed" }, 401);
  try {
    const { def } = await c.forms.submit(params.id!, (await request.json()) as Record<string, unknown>);
    return json({ message: def.successMessage });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
