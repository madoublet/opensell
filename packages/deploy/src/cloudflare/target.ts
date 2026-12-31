import { spawn } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { RATE_LIMITS } from "@opensell/site/backend";
import { bundle, lastLines, pkgRequire, SRC_DIR } from "../common.ts";
import type { DeployContext, DeployTarget, HeaderRule, PublishTarget } from "../types.ts";

/**
 * Cloudflare: the static build as Workers static assets, one small Worker for /api/*
 * (worker.ts) and a D1 database, deployed with wrangler. Needs CLOUDFLARE_API_TOKEN
 * (Workers Scripts: Edit, D1: Edit, Account Settings: Read) and CLOUDFLARE_ACCOUNT_ID.
 *
 * resources: { d1: { name, id } }
 */
const WORKER_ENTRY = join(SRC_DIR, "cloudflare", "worker.ts");

/** Workers static assets' _headers file. */
const headersFile = (rules: HeaderRule[]) => rules.map((r) => `${r.path}\n${Object.entries(r.headers).map(([k, v]) => `  ${k}: ${v}`).join("\n")}`).join("\n") + "\n";

/** wrangler's rate-limit bindings, one per kind (see RATE_LIMITS). */
const LIMIT_BINDINGS = { form: ["LIMIT_FORMS", "4101"], checkout: ["LIMIT_CHECKOUT", "4102"], event: ["LIMIT_EVENTS", "4103"], assistant: ["LIMIT_ASSISTANT", "4104"], lookup: ["LIMIT_LOOKUP", "4105"] } as const;

type D1 = { name: string; id: string };

export const cloudflare: DeployTarget = {
  id: "cloudflare",
  label: "Cloudflare",
  description: "Workers static assets, one Worker for checkout and forms, and a D1 database. The free plan covers a small store.",
  settings: [
    {
      key: "CLOUDFLARE_API_TOKEN",
      label: "API token",
      secret: true,
      help: "My Profile → API Tokens → Create Token → Custom token, with Account permissions Workers Scripts: Edit, D1: Edit and Account Settings: Read.",
    },
    { key: "CLOUDFLARE_ACCOUNT_ID", label: "Account ID", help: "In the Workers & Pages sidebar.", placeholder: "32 letters and digits", pattern: "^[0-9a-f]{32}$", patternHint: "an account ID is 32 letters and digits" },
  ],

  ready(env) {
    if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) return { ok: false, reason: "Add your Cloudflare API token and account ID in Settings → Keys to publish to Cloudflare" };
    return { ok: true };
  },

  async verify(env) {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts`, { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` } }).catch(() => null);
    if (!res) return { ok: false, message: "Couldn't reach Cloudflare." };
    if (res.ok) return { ok: true, message: "Connected to your Cloudflare account." };
    const body = (await res.json().catch(() => ({}))) as { errors?: { message?: string }[] };
    return { ok: false, message: `Cloudflare refused the token or account ID: ${body.errors?.[0]?.message ?? res.status}` };
  },

  /** Creates the site's D1 database, or reuses one with its name. */
  async setup(ctx, name) {
    const list = async () => JSON.parse(await wrangler(ctx, ["d1", "list", "--json"])) as { name: string; uuid: string }[];
    let db = (await list()).find((d) => d.name === name);
    if (!db) {
      ctx.log("Creating the database…");
      await wrangler(ctx, ["d1", "create", name]);
      db = (await list()).find((d) => d.name === name);
      if (!db) throw new Error("Cloudflare didn't create the database. Check the token has D1: Edit.");
    }
    return { d1: { name: db.name, id: db.uuid } satisfies D1 };
  },

  async deploy(ctx, target, b) {
    const d1 = target.resources.d1 as D1 | undefined;
    if (!d1?.id) throw new Error("This site has no D1 database yet. Publish again to create one.");
    await writeFile(join(b.publicDir, "_headers"), headersFile(b.headers));
    await bundle({ entry: WORKER_ENTRY, outfile: join(ctx.workDir, "worker.js"), options: b.options, platform: "neutral" });
    const config = {
      $schema: "node_modules/wrangler/config-schema.json",
      name: target.name,
      main: "worker.js",
      compatibility_date: "2026-12-01",
      workers_dev: true,
      assets: { directory: b.publicDir, binding: "ASSETS", run_worker_first: ["/api/*"], html_handling: "auto-trailing-slash", not_found_handling: "404-page" },
      d1_databases: [{ binding: "DB", database_name: d1.name, database_id: d1.id }],
      // Per-visitor limits against spam and abuse.
      ratelimits: Object.entries(LIMIT_BINDINGS).map(([kind, [name, id]]) => ({ name, namespace_id: id, simple: RATE_LIMITS[kind as keyof typeof RATE_LIMITS] })),
      observability: { enabled: true },
    };
    await writeFile(join(ctx.workDir, "wrangler.jsonc"), JSON.stringify(config, null, 2));
    const out = await wrangler(ctx, ["deploy"]);
    const url = /https:\/\/[\w.-]+\.workers\.dev/.exec(out)?.[0] ?? target.url;
    if (!url) throw new Error("Cloudflare didn't say where the site is. Check the Worker in the Cloudflare dashboard.");
    return { url };
  },

  async setSecrets(ctx, _target: PublishTarget, secrets) {
    const file = join(ctx.workDir, ".secrets.json");
    await writeFile(file, JSON.stringify(secrets), { mode: 0o600 });
    try {
      await wrangler(ctx, ["secret", "bulk", file]);
    } finally {
      await rm(file, { force: true });
    }
  },
};

function wrangler(ctx: DeployContext, args: string[]): Promise<string> {
  const bin = join(dirname(pkgRequire.resolve("wrangler/package.json")), "bin", "wrangler.js");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd: ctx.workDir,
      env: { ...process.env, CLOUDFLARE_API_TOKEN: ctx.env.CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: ctx.env.CLOUDFLARE_ACCOUNT_ID, WRANGLER_SEND_METRICS: "false", CI: "1" },
    });
    let out = ""; // stdout: what callers parse (e.g. --json)
    let all = ""; // both streams, for error messages
    child.stdout.on("data", (d) => ((out += d), (all += d)));
    child.stderr.on("data", (d) => (all += d));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`Publishing failed: ${lastLines(all)}`))));
  });
}
