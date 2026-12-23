// Added by Open Sell: receives form submissions and queues them in the site's database;
// Open Sell collects the queue and saves each one into the form's app. Visitors only ever
// talk to this site, and the site never needs to reach Open Sell.
import type { APIRoute } from "astro";
import { queueSubmission, siteConfig, type PublicForm } from "../../../../lib/opensell/config";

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

  const form = (await siteConfig()).json<Record<string, PublicForm>>("forms")?.[params.id!];
  if (!form) return Response.json({ error: "This form isn't available any more" }, { status: 404 });
  // Keep only the form's own fields, and check the required ones here so visitors hear about it straight away.
  const data: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const f of form.fields) {
    const v = values[f.slug];
    const empty = v === undefined || v === null || (typeof v === "string" && v.trim() === "");
    if (f.required && f.type !== "boolean" && empty) missing.push(f.label);
    if (f.type === "select" && !empty && f.options && !f.options.includes(String(v))) {
      return Response.json({ error: `Choose one of the options for ${f.label}` }, { status: 400 });
    }
    if (!empty) data[f.slug] = typeof v === "string" ? v.slice(0, 5000) : v;
  }
  if (missing.length) return Response.json({ error: `Please fill in ${missing.join(", ")}` }, { status: 400 });
  if (form.consentLabel) data._marketing = values._marketing === true; // the visitor's marketing opt-in, never pre-ticked

  try {
    await queueSubmission(form.id, data);
    return Response.json({ ok: true, message: form.successMessage });
  } catch {
    return Response.json({ error: "Couldn't save that just now. Please try again." }, { status: 500 });
  }
};
