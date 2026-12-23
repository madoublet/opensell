// Added by StoreRig: receives form submissions and hands them to StoreRig, which saves them
// into the form's app. Visitors only ever talk to this site, never to StoreRig directly.
import type { APIRoute } from "astro";
import { callHarness } from "../../../../lib/storerig/harness";

export const prerender = false;

const recent = new Map<string, number[]>(); // ip -> submission times, for a simple rate limit

export const POST: APIRoute = async ({ params, request, clientAddress }) => {
  const ip = clientAddress ?? "unknown";
  const now = Date.now();
  const times = (recent.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (times.length >= 5) return Response.json({ error: "Too many submissions. Try again in a minute." }, { status: 429 });
  recent.set(ip, [...times, now]);

  let values: Record<string, unknown>;
  try {
    values = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid submission" }, { status: 400 });
  }
  if (values._hp) return Response.json({ ok: true }); // honeypot filled: quietly drop bots
  delete values._hp;

  try {
    const result = await callHarness<{ message: string }>(`/forms/${encodeURIComponent(params.id!)}`, { method: "POST", body: values });
    return Response.json({ ok: true, message: result.message });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
};
