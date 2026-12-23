import type { APIRoute } from "astro";
import { getContext, json } from "../../lib/server.ts";
import { SiteManager } from "../../lib/site-manager.ts";

/** Website status. For an Open Sell-managed site this includes setup progress. */
export const GET: APIRoute = async () => {
  const { content, site } = await getContext();
  const reachable = await content.isReachable();
  // Restart setup if the managed site went away (e.g. its dev server was stopped).
  if (site && !reachable && site.snapshot().status !== "error") void site.ensure();
  const local = site instanceof SiteManager;
  return json({
    siteUrl: content.siteUrl,
    adminUrl: content.adminUrl,
    // The local site runs EmDash's dev server, which offers a sign-in that skips passkeys; live sites use your passkey.
    editUrl: local ? `${content.siteUrl}/_emdash/api/setup/dev-bypass?redirect=/_emdash/admin` : content.adminUrl,
    reachable,
    site: site?.snapshot() ?? { managed: false },
  });
};

/** Retry setup after an error; { action: "rebuild" } recreates the site on the default theme, keeping its basics; { action: "reset" } starts a brand-new site. */
export const POST: APIRoute = async ({ request }) => {
  const { site } = await getContext();
  if (!site) return json({ error: "This Open Sell is connected to an existing site (EMDASH_URL)" }, 400);
  const body = (await request.json().catch(() => ({}))) as { action?: string };
  if ((body.action === "rebuild" || body.action === "reset") && !(site instanceof SiteManager)) {
    return json({ error: "Rebuilding applies to the local site. Your live site is changed through the assistant or the EmDash admin." }, 400);
  }
  void (site instanceof SiteManager && body.action === "rebuild" ? site.rebuild() : site instanceof SiteManager && body.action === "reset" ? site.rebuild({ fresh: true }) : site.ensure());
  return json({ ok: true });
};
