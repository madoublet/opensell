import { existsSync } from "node:fs";
import { chmod, readFile, rename, writeFile } from "node:fs/promises";
import { DEPLOY_TARGETS } from "@opensell/deploy";
import { normalizeShop } from "@opensell/data";
import { SHOPIFY_VERSION, shopifyToken, SQUARE_VERSION } from "@opensell/site";
import { commerceName, commerceReady, SHOPIFY_SCOPES, squareSandbox } from "./commerce.ts";

/**
 * Open Sell's own settings from .env (keys, models, hosting), editable in Settings → Keys so a
 * merchant can type their keys in on first run instead of editing a file. Secrets are written to
 * .env (0600, gitignored) and never sent back to the browser, only whether they're set and their
 * last four characters.
 *
 * Developer-only settings (OPENSELL_SITE_DIR, OPENSELL_DB, OPENSELL_HOSTS, …) stay in the file.
 */
export interface EnvSetting {
  key: string;
  label: string;
  group: "store" | "stripe" | "ai" | "hosting";
  section?: string; // a sub-heading inside the group (a deploy target's name)
  secret?: boolean;
  help?: string;
  placeholder?: string;
  pattern?: string;
  patternHint?: string;
  options?: { value: string; label: string }[];
  kind?: "timezone";
  /** Shown only when another setting has one of these values ("" matches unset). */
  when?: { key: string; values: string[] };
}

const AI_PROVIDERS = [
  { value: "openrouter", label: "OpenRouter: one key for the assistant, Builder and Designer (recommended)" },
  { value: "anthropic", label: "Anthropic: Claude directly" },
  { value: "openai-compatible", label: "A local or self-hosted model (Ollama, LM Studio, vLLM…)" },
];
const isOpenRouter = { key: "AI_PROVIDER", values: ["openrouter"] };
const isAnthropic = { key: "AI_PROVIDER", values: ["anthropic", ""] }; // the default provider
const isLocal = { key: "AI_PROVIDER", values: ["openai-compatible"] };
const isStripe = { key: "COMMERCE_PROVIDER", values: ["", "stripe"] }; // the default provider
const isSquare = { key: "COMMERCE_PROVIDER", values: ["square"] };
const isShopify = { key: "COMMERCE_PROVIDER", values: ["shopify"] };

export const ENV_SETTINGS: EnvSetting[] = [
  { key: "STORE_TIMEZONE", label: "Time zone", group: "store", kind: "timezone", help: "For bookings, \"today\" and the dashboard. Leave empty to use this computer's." },

  { key: "COMMERCE_PROVIDER", label: "Provider", group: "stripe", options: [{ value: "", label: "Stripe" }, { value: "square", label: "Square" }, { value: "shopify", label: "Shopify" }], help: "Where your products, customers and orders live, and who takes payment. One per store." },
  { key: "STRIPE_SECRET_KEY", label: "Stripe secret key", group: "stripe", when: isStripe, secret: true, placeholder: "sk_test_…", pattern: "^(sk|rk)_(test|live)_[A-Za-z0-9]+$", patternHint: "Stripe secret keys start with sk_test_ or sk_live_", help: "Stripe → Developers → API keys. Start with the test key; switch to the live one when you're ready to take real payments." },

  { key: "SQUARE_ACCESS_TOKEN", label: "Square access token", group: "stripe", when: isSquare, secret: true, placeholder: "EAAA…", pattern: "^[A-Za-z0-9_-]{20,}$", patternHint: "paste the whole access token", help: "developer.squareup.com → your application → Credentials. Use the Sandbox token to try things out, then the Production one." },
  { key: "SQUARE_ENVIRONMENT", label: "Square mode", group: "stripe", when: isSquare, options: [{ value: "", label: "Sandbox: test payments only" }, { value: "production", label: "Production: real payments" }], help: "Must match the token: Sandbox tokens only work in Sandbox." },
  { key: "SQUARE_LOCATION_ID", label: "Square location", group: "stripe", when: isSquare, placeholder: "the first active location", pattern: "^[A-Za-z0-9]{6,40}$", patternHint: "a Square location id, e.g. L8X2…", help: "Which of your Square locations sells online. Leave empty to use the first active one." },

  { key: "SHOPIFY_STORE", label: "Shopify store", group: "stripe", when: isShopify, placeholder: "your-store.myshopify.com", pattern: "^(https://)?[a-z0-9][a-z0-9-]*(\\.myshopify\\.com)?/?$", patternHint: "your store's myshopify.com address, e.g. your-store.myshopify.com", help: "Shopify admin → Settings → Domains shows it (the one ending in .myshopify.com)." },
  { key: "SHOPIFY_CLIENT_ID", label: "App client ID", group: "stripe", when: isShopify, placeholder: "from the Dev Dashboard", pattern: "^[A-Za-z0-9]{16,64}$", patternHint: "paste the app's Client ID", help: "dev.shopify.com → Apps → Create app, give it the scopes in Open Sell's setup guide, release it and install it on your store. Then Settings → Credentials." },
  { key: "SHOPIFY_CLIENT_SECRET", label: "App secret", group: "stripe", when: isShopify, secret: true, placeholder: "shpss_…", pattern: "^[A-Za-z0-9_]{16,}$", patternHint: "paste the app's Secret", help: "Next to the Client ID. Open Sell exchanges the two for a token that lasts a day, and renews it." },
  { key: "SHOPIFY_ACCESS_TOKEN", label: "Or: admin API access token", group: "stripe", when: isShopify, secret: true, placeholder: "shpat_…", pattern: "^shpat_[A-Za-z0-9]+$", patternHint: "admin API tokens start with shpat_", help: "Only if you already have an app made in Shopify's admin (Settings → Apps → Develop apps). It's used instead of the client ID and secret." },

  { key: "AI_PROVIDER", label: "Provider", group: "ai", options: AI_PROVIDERS },
  { key: "OPENROUTER_API_KEY", label: "OpenRouter key", group: "ai", secret: true, placeholder: "sk-or-…", pattern: "^sk-or-", patternHint: "OpenRouter keys start with sk-or-", help: "openrouter.ai → Keys. Also used by the Builder and Designer, and by the shopping assistant unless it has its own key." },
  { key: "OPENROUTER_MODEL", label: "Assistant model", group: "ai", placeholder: "anthropic/claude-haiku-5.5", when: isOpenRouter, help: "Any model id from openrouter.ai/models." },
  { key: "ANTHROPIC_API_KEY", label: "Anthropic key", group: "ai", secret: true, placeholder: "sk-ant-…", pattern: "^sk-ant-", patternHint: "Anthropic keys start with sk-ant-", when: isAnthropic, help: "console.anthropic.com → API keys." },
  { key: "ANTHROPIC_MODEL", label: "Assistant model", group: "ai", placeholder: "claude-opus-5-5", when: isAnthropic },
  { key: "AI_BASE_URL", label: "Server address", group: "ai", placeholder: "http://localhost:11434/v1", pattern: "^https?://", patternHint: "an address starting with http:// or https://", when: isLocal },
  { key: "AI_MODEL", label: "Model", group: "ai", placeholder: "llama3.3", when: isLocal },
  { key: "AI_API_KEY", label: "Key (if it needs one)", group: "ai", secret: true, when: isLocal },
  { key: "BUILDER_MODEL", label: "Builder model", group: "ai", section: "Teammates", placeholder: "anthropic/claude-sonnet-5.6", help: "A stronger model for big jobs, through OpenRouter. \"off\" turns it off." },
  { key: "IMAGE_MODEL", label: "Designer model", group: "ai", section: "Teammates", placeholder: "google/gemini-3.1-flash-image", help: "Makes images and logos, through OpenRouter. \"off\" turns it off." },
  { key: "TRANSLATION_MODEL", label: "Translation model", group: "ai", section: "Teammates", placeholder: "deepseek/deepseek-v4.1-flash-1214", help: "Translates your site into its other languages (Settings → Languages & currency), through OpenRouter." },

  {
    key: "OPENSELL_DEPLOY",
    label: "Publish to",
    group: "hosting",
    options: [{ value: "", label: "Whichever is set up" }, ...DEPLOY_TARGETS.map((t) => ({ value: t.id, label: t.label }))],
    help: "Only matters for the first publish; a site stays where it was first published.",
  },
  ...DEPLOY_TARGETS.flatMap((t) => t.settings.map((s): EnvSetting => ({ ...s, group: "hosting", section: t.label }))),
  { key: "OPENSELL_WORKER_NAME", label: "Site name", group: "hosting", section: "Advanced", placeholder: "your-store-store", pattern: "^[a-z0-9][a-z0-9-]{1,40}$", patternHint: "lowercase letters, digits and dashes", help: "What the site's resources are called in your cloud account. Set it before the first publish." },
];

const KNOWN = new Map(ENV_SETTINGS.map((s) => [s.key, s]));
const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

/** A value as .env writes it: bare when it's simple, else in a quote it doesn't contain (.env has no escapes). */
function serialize(value: string): string {
  if (/^[A-Za-z0-9_\-.:/@+,]*$/.test(value)) return value;
  const q = ["'", '"', "`"].find((c) => !value.includes(c))!;
  return `${q}${value}${q}`;
}

/** Checks values against their settings. Returns one message per problem. */
export function validate(values: Record<string, string | null>): string[] {
  const problems: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    const s = KNOWN.get(key);
    if (!s) problems.push(`${key} can't be set here`);
    else if (value !== null && /[\r\n]/.test(value)) problems.push(`${s.label} must be on one line`);
    else if (value && ["'", '"', "`"].every((c) => value.includes(c))) problems.push(`${s.label} can't contain all three kinds of quote`);
    else if (value && s.options && !s.options.some((o) => o.value === value)) problems.push(`${s.label}: choose one of the options`);
    else if (value && s.pattern && !new RegExp(s.pattern).test(value)) problems.push(`${s.label} doesn't look right: ${s.patternHint ?? "check it"}`);
  }
  return problems;
}

/**
 * Writes settings to the .env file and to process.env: an existing line is replaced where it is
 * (comments and order kept), a new one goes at the end, and an empty value removes the line.
 */
export async function writeEnv(file: string, values: Record<string, string | null>, env: Record<string, string | undefined> = process.env): Promise<void> {
  const lines = existsSync(file) ? (await readFile(file, "utf8")).split("\n") : [];
  const pending = new Map(Object.entries(values).map(([k, v]) => [k, v?.trim() || null]));
  const out: string[] = [];
  for (const line of lines) {
    const key = LINE.exec(line)?.[1];
    if (!key || !pending.has(key)) {
      out.push(line);
      continue;
    }
    const value = pending.get(key);
    if (value) out.push(`${key}=${serialize(value)}`);
    pending.set(key, undefined as never); // done; later duplicates of this key are dropped
  }
  const added = [...pending].filter(([, v]) => v);
  if (added.length) {
    while (out.length && out[out.length - 1] === "") out.pop();
    out.push("", "# Set in Open Sell's settings", ...added.map(([k, v]) => `${k}=${serialize(v!)}`));
  }
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, out.join("\n").replace(/\n*$/, "\n"), { mode: 0o600 });
  await rename(tmp, file);
  await chmod(file, 0o600);
  for (const [key, value] of Object.entries(values)) {
    if (value?.trim()) env[key] = value.trim();
    else delete env[key];
  }
}

/** What the browser may see: plain values, and for secrets only whether they're set. */
export function describe(env: Record<string, string | undefined>) {
  return ENV_SETTINGS.map((s) => {
    const value = env[s.key] ?? "";
    return {
      ...s,
      set: value !== "",
      value: s.secret ? "" : value,
      hint: s.secret && value.length >= 12 ? `…${value.slice(-4)}` : s.secret && value ? "set" : "",
    };
  });
}

/** Whether each part is configured enough to use (no network calls). */
export function readiness(env: Record<string, string | undefined>) {
  const provider = env.AI_PROVIDER || "anthropic";
  const ai =
    provider === "openrouter" ? Boolean(env.OPENROUTER_API_KEY || env.OPENROUTER_KEY) : provider === "anthropic" ? Boolean(env.ANTHROPIC_API_KEY) : provider === "openai-compatible" ? Boolean(env.AI_BASE_URL && env.AI_MODEL) : false;
  return { ai, stripe: commerceReady(env), hosting: DEPLOY_TARGETS.some((t) => t.ready(env).ok) };
}

export type Check = { ok: boolean; message: string };
const timeout = () => AbortSignal.timeout(10_000);

/** Tries the configured keys against each service, so the merchant knows they work. */
export async function verify(group: EnvSetting["group"], env: Record<string, string | undefined>): Promise<Check | null> {
  try {
    if (group === "stripe" && commerceName(env) === "square") {
      if (!env.SQUARE_ACCESS_TOKEN) return null;
      const sandbox = squareSandbox(env);
      const res = await fetch(`https://connect.${sandbox ? "squareupsandbox" : "squareup"}.com/v2/locations`, { headers: { authorization: `Bearer ${env.SQUARE_ACCESS_TOKEN}`, "square-version": SQUARE_VERSION }, signal: timeout() });
      const body = (await res.json().catch(() => ({}))) as { locations?: { id: string; name?: string; status?: string }[]; errors?: { detail?: string }[] };
      if (!res.ok) return { ok: false, message: `Square refused the token${sandbox ? " in Sandbox mode (is it a Production token?)" : " in Production mode (is it a Sandbox token?)"}: ${body.errors?.[0]?.detail ?? res.status}` };
      const location = env.SQUARE_LOCATION_ID ? body.locations?.find((l) => l.id === env.SQUARE_LOCATION_ID) : body.locations?.find((l) => l.status === "ACTIVE");
      if (!location) return { ok: false, message: env.SQUARE_LOCATION_ID ? "Connected to Square, but that location isn't in this account." : "Connected to Square, but the account has no active location." };
      return { ok: true, message: `Connected to Square${sandbox ? " in Sandbox: no real payments yet" : ", taking real payments"}. Selling from ${location.name ?? location.id}.` };
    }
    if (group === "stripe" && commerceName(env) === "shopify") {
      if (!commerceReady(env)) return null;
      const shop = normalizeShop(env.SHOPIFY_STORE!);
      const token = await shopifyToken({ shop, clientId: env.SHOPIFY_CLIENT_ID, clientSecret: env.SHOPIFY_CLIENT_SECRET, accessToken: env.SHOPIFY_ACCESS_TOKEN }).catch((err: Error) => err);
      if (token instanceof Error) return { ok: false, message: `${token.message}. Check the store address, and that the app is installed on this store and in the same Shopify organization.` };
      const query = "{ shop { name } currentAppInstallation { accessScopes { handle } } }";
      const res = await fetch(`https://${shop}/admin/api/${SHOPIFY_VERSION}/graphql.json`, { method: "POST", headers: { "content-type": "application/json", "x-shopify-access-token": token }, body: JSON.stringify({ query }), signal: timeout() });
      const body = (await res.json().catch(() => ({}))) as { data?: { shop: { name: string }; currentAppInstallation: { accessScopes: { handle: string }[] } }; errors?: unknown };
      if (!res.ok || !body.data) return { ok: false, message: `Shopify refused the connection (${res.status}).` };
      const have = new Set(body.data.currentAppInstallation.accessScopes.map((s) => s.handle));
      const missing = SHOPIFY_SCOPES.filter((s) => !have.has(s));
      if (missing.length) return { ok: false, message: `Connected to ${body.data.shop.name}, but the app is missing these scopes: ${missing.join(", ")}. Add them to the app's version in the Dev Dashboard, release it, and approve it on the store.` };
      return { ok: true, message: `Connected to ${body.data.shop.name} on Shopify.` };
    }
    if (group === "stripe") {
      if (!env.STRIPE_SECRET_KEY) return null;
      const res = await fetch("https://api.stripe.com/v1/balance", { headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}` }, signal: timeout() });
      if (!res.ok) return { ok: false, message: `Stripe refused the key: ${((await res.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? res.status}` };
      return { ok: true, message: `Connected to Stripe${env.STRIPE_SECRET_KEY.includes("_test_") ? " in test mode: no real payments yet" : ", taking real payments"}.` };
    }
    if (group === "ai") {
      const provider = env.AI_PROVIDER || "anthropic";
      if (!readiness(env).ai) return null;
      if (provider === "openrouter") {
        const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY || env.OPENROUTER_KEY}` }, signal: timeout() });
        return res.ok ? { ok: true, message: "Connected to OpenRouter." } : { ok: false, message: `OpenRouter refused the key (${res.status}).` };
      }
      if (provider === "anthropic") {
        const res = await fetch("https://api.anthropic.com/v1/models?limit=1", { headers: { "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01" }, signal: timeout() });
        return res.ok ? { ok: true, message: "Connected to Anthropic." } : { ok: false, message: `Anthropic refused the key (${res.status}).` };
      }
      const res = await fetch(`${env.AI_BASE_URL!.replace(/\/+$/, "")}/models`, { headers: env.AI_API_KEY ? { authorization: `Bearer ${env.AI_API_KEY}` } : {}, signal: timeout() });
      return res.ok ? { ok: true, message: `Connected to ${new URL(env.AI_BASE_URL!).host}.` } : { ok: false, message: `The model server answered ${res.status}.` };
    }
    if (group === "hosting") {
      const ready = DEPLOY_TARGETS.filter((t) => t.ready(env).ok);
      if (!ready.length) return null;
      const results = await Promise.all(ready.map(async (t) => ({ t, r: await t.verify(env) })));
      return { ok: results.every((x) => x.r.ok), message: results.map((x) => x.r.message).join(" ") };
    }
    return null;
  } catch (err) {
    return { ok: false, message: `Couldn't check: ${(err as Error).message}` };
  }
}
