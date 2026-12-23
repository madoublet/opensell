// Added by Open Sell: Stripe tells the store when a checkout completes, so stock goes down
// straight away, whether or not Open Sell is running. Open Sell registers this endpoint and
// gives the site its signing secret (STRIPE_WEBHOOK_SECRET).
import type { APIRoute } from "astro";
import { applyOrderToStock } from "../../../lib/opensell/stripe";

export const prerender = false;

const TOLERANCE_S = 300;

/** Checks Stripe's signature header (t=…,v1=…) with HMAC-SHA256 over "t.body". */
async function verify(body: string, header: string | null, secret: string): Promise<boolean> {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > TOLERANCE_S) return false;
  const signatures = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return signatures.some((s) => s.length === expected.length && [...s].reduce((d, c, i) => d | (c.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0);
}

export const POST: APIRoute = async ({ request }) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response("Webhook secret not configured", { status: 503 });
  const body = await request.text();
  if (!(await verify(body, request.headers.get("stripe-signature"), secret))) return new Response("Bad signature", { status: 400 });
  const event = JSON.parse(body) as { type: string; data: { object: { id: string } } };
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    try {
      await applyOrderToStock(event.data.object.id);
    } catch (err) {
      // Let Stripe retry; Open Sell's order check is the backstop.
      return new Response(err instanceof Error ? err.message : String(err), { status: 500 });
    }
  }
  return Response.json({ received: true });
};
