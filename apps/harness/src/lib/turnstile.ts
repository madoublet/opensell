/**
 * Cloudflare Turnstile (spam protection for website forms), managed through Cloudflare's API with
 * Open Sell's token (it needs Account → Turnstile: Edit). A widget is tied to the hostnames it may
 * run on, so it's created for the live site's address and updated when the address changes.
 */
interface Env {
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
}

interface Widget {
  sitekey: string;
  secret?: string;
  name: string;
  domains: string[];
  mode: string;
}

async function cf<T>(env: Env, method: string, path: string, body?: unknown): Promise<T> {
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) throw new Error("Add your Cloudflare API token and account ID in Settings → Keys first");
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/challenges/widgets${path}`, {
    method,
    headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json()) as { success: boolean; result: T; errors?: { message: string }[] };
  if (!data.success) {
    const msg = data.errors?.[0]?.message ?? `Cloudflare said no (${res.status})`;
    if (res.status === 403 || /auth/i.test(msg)) throw new Error("Your Cloudflare token can't manage Turnstile. Edit the token to add Account → Turnstile: Edit, or enter your own keys.");
    throw new Error(msg);
  }
  return data.result;
}

/** Creates a managed-mode widget for these hostnames; returns its public site key and secret. */
export async function createWidget(env: Env, name: string, domains: string[]): Promise<{ siteKey: string; secret: string }> {
  const w = await cf<Widget>(env, "POST", "", { name: name.slice(0, 254), domains, mode: "managed" });
  if (!w.secret) throw new Error("Cloudflare didn't return the widget's secret");
  return { siteKey: w.sitekey, secret: w.secret };
}

/** Makes sure the widget may run on `domain` (e.g. after the site moves to a new address). */
export async function ensureDomain(env: Env, siteKey: string, domain: string): Promise<void> {
  const w = await cf<Widget>(env, "GET", `/${siteKey}`);
  if (w.domains.includes(domain)) return;
  await cf<Widget>(env, "PUT", `/${siteKey}`, { name: w.name, mode: w.mode, domains: [...w.domains, domain] });
}
