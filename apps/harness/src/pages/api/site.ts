import type { APIRoute } from "astro";
import { getContext, json } from "../../lib/server.ts";

/** Website status. For a StoreRig-managed site this includes setup progress. */
export const GET: APIRoute = async () => {
  const { content, site } = await getContext();
  const reachable = await content.isReachable();
  // Restart setup if the managed site went away (e.g. its dev server was stopped).
  if (site && !reachable && site.snapshot().status !== "error") void site.ensure();
  return json({
    siteUrl: content.siteUrl,
    adminUrl: content.adminUrl,
    // The managed site runs EmDash's dev server locally, which offers a sign-in that skips passkey setup.
    editUrl: site ? `${content.siteUrl}/_emdash/api/setup/dev-bypass?redirect=/_emdash/admin` : content.adminUrl,
    reachable,
    site: site?.snapshot() ?? { managed: false },
  });
};

/** Retry setup after an error, or { action: "rebuild" } to recreate the site on the default theme. */
export const POST: APIRoute = async ({ request }) => {
  const { site } = await getContext();
  if (!site) return json({ error: "This StoreRig is connected to an existing site (EMDASH_URL)" }, 400);
  const body = (await request.json().catch(() => ({}))) as { action?: string };
  void (body.action === "rebuild" ? site.rebuild() : site.ensure());
  return json({ ok: true });
};
