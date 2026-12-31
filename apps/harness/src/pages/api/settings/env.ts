import type { APIRoute } from "astro";
import { describe, ENV_SETTINGS, readiness, validate, verify, writeEnv, type EnvSetting } from "../../../lib/env-settings.ts";
import { envFile, errorMessage, json, reloadContext } from "../../../lib/server.ts";

/**
 * Open Sell's own settings (Settings → Keys, and the first-run setup):
 *   GET                       every setting (secrets only as set / last four), and what's ready
 *   PUT { values }            save to .env, reload, and check the changed services' keys work
 *   POST { group }            check one service's keys again
 */
export const GET: APIRoute = async () => json({ settings: describe(process.env), ready: readiness(process.env) });

export const PUT: APIRoute = async ({ request }) => {
  const body = (await request.json().catch(() => ({}))) as { values?: Record<string, unknown> };
  const values = Object.fromEntries(Object.entries(body.values ?? {}).map(([k, v]) => [k, typeof v === "string" ? v : null]));
  const problems = validate(values);
  if (problems.length) return json({ error: problems.join("\n") }, 422);
  try {
    await writeEnv(envFile(), values);
    await reloadContext();
  } catch (err) {
    return json({ error: `Couldn't save: ${errorMessage(err)}` }, 500);
  }
  const groups = [...new Set(Object.keys(values).map((k) => ENV_SETTINGS.find((s) => s.key === k)!.group))];
  const checks = Object.fromEntries(await Promise.all(groups.map(async (g) => [g, await verify(g, process.env)] as const)));
  return json({ settings: describe(process.env), ready: readiness(process.env), checks });
};

export const POST: APIRoute = async ({ request }) => {
  const { group } = (await request.json().catch(() => ({}))) as { group?: EnvSetting["group"] };
  if (!group || !["store", "stripe", "ai", "hosting"].includes(group)) return json({ error: "Which service?" }, 400);
  return json({ check: await verify(group, process.env) });
};
