import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../../lib/server.ts";
import { appSummary, statusFor } from "../_shared.ts";

/** One app: what it may do, recent calls and its island renders. */
export const GET: APIRoute = async ({ params }) => {
  const c = await getContext();
  const install = await c.mcpApps.host.get(params.id!);
  if (!install) return json({ error: "That app isn't installed" }, 404);
  const [calls, islands] = await Promise.all([c.mcpApps.host.callLog(install.appId, 50), c.mcpApps.store.islands(install.appId)]);
  return json({
    app: appSummary(install),
    calls,
    islands: islands.map((r) => ({ key: r.key, renderedAt: r.renderedAt, attemptedAt: r.attemptedAt, error: r.error })),
  });
};

/** { enabled } turns it on or off; { approveUpdate: hash } approves a pending update. */
export const PATCH: APIRoute = async ({ params, request }) => {
  const c = await getContext();
  const body = (await request.json()) as { enabled?: boolean; approveUpdate?: string };
  try {
    let install;
    if (body.approveUpdate) install = await c.mcpApps.host.approveUpdate(params.id!, body.approveUpdate);
    else if (typeof body.enabled === "boolean") install = await c.mcpApps.host.setEnabled(params.id!, body.enabled);
    else return json({ error: "Nothing to change" }, 400);
    // Turning an app off removes its islands at the next publish; turning it on brings them back.
    void c.mcpApps.refreshIslands({ onlyMissing: true }).finally(() => c.storefront.autoPublish());
    return json({ app: appSummary(install) });
  } catch (e) {
    return json({ error: errorMessage(e) }, statusFor(e));
  }
};

/** Removes the app: it's told, its grant and keys are deleted, and its islands come off the website. */
export const DELETE: APIRoute = async ({ params }) => {
  const c = await getContext();
  try {
    await c.mcpApps.host.uninstall(params.id!);
    if (await c.mcpApps.removeFromSite(params.id!)) void c.storefront.autoPublish();
    return json({ ok: true });
  } catch (e) {
    return json({ error: errorMessage(e) }, statusFor(e));
  }
};
