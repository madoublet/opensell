import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** GitHub sync status, and whether a repository can be created from here. */
export const GET: APIRoute = async () => {
  const c = await getContext();
  const [status, create] = await Promise.all([c.gitSync.status(), c.gitSync.canCreate()]);
  return json({ ...status, canCreate: create.ok, githubUser: create.user });
};

/** { action: "connect", remote, branch? } | { action: "create", name } | { action: "push", message?, force? } | { action: "pull" } */
export const POST: APIRoute = async ({ request }) => {
  const c = await getContext();
  const body = (await request.json()) as { action?: string; remote?: string; branch?: string; name?: string; message?: string; force?: boolean };
  try {
    switch (body.action) {
      case "connect":
        return json(await c.gitSync.connect(body.remote ?? "", body.branch || "main"));
      case "create":
        return json(await c.gitSync.create(body.name ?? ""));
      case "push":
        return json(await c.gitSync.push({ message: body.message, force: body.force === true }));
      case "pull":
        return json(await c.gitSync.pull());
      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (e) {
    return json({ error: errorMessage(e) }, 400);
  }
};

/** Stops syncing (the repository on GitHub is left as it is). */
export const DELETE: APIRoute = async () => {
  const c = await getContext();
  await c.gitSync.disconnect();
  return json({ ok: true });
};
