// Added by Open Sell: how Open Sell manages this site's Open Sell settings and collects form
// submissions. Only requests carrying the shared secret are accepted.
import type { APIRoute } from "astro";
import { claimSubmissions, fromOpenSell, readConfig, removeSubmissions, writeConfig } from "../../../lib/opensell/config";

export const prerender = false;

type Op =
  | { op: "ping" }
  | { op: "get"; keys?: string[] }
  | { op: "set"; entries: Record<string, string | null> }
  | { op: "submissions"; limit?: number }
  | { op: "ack"; ids: string[] };

export const POST: APIRoute = async ({ request }) => {
  if (!process.env.OPENSELL_SECRET) return Response.json({ error: "OPENSELL_SECRET isn't set on this site" }, { status: 503 });
  if (!fromOpenSell(request)) return Response.json({ error: "Not allowed" }, { status: 401 });
  let body: Op;
  try {
    body = (await request.json()) as Op;
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    switch (body.op) {
      case "ping":
        return Response.json({ ok: true, kit: 2 });
      case "get":
        return Response.json({ values: await readConfig(body.keys) });
      case "set":
        await writeConfig(body.entries ?? {});
        return Response.json({ ok: true });
      case "submissions":
        return Response.json({ submissions: await claimSubmissions(body.limit) });
      case "ack":
        await removeSubmissions(body.ids ?? []);
        return Response.json({ ok: true });
      default:
        return Response.json({ error: "Unknown operation" }, { status: 400 });
    }
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
};
