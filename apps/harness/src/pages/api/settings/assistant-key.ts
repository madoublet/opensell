import type { APIRoute } from "astro";
import { z } from "zod";
import { checkKey } from "../../../lib/assistant-key.ts";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** Whose OpenRouter key the shopping assistant uses, and that key's credit limit and spend so far. */
export const GET: APIRoute = async () => {
  const { storefront } = await getContext();
  const key = await storefront.assistantKey.current();
  if (!key) return json({ source: null });
  try {
    return json({ source: key.source, ...(await checkKey(key.key)) });
  } catch (err) {
    return json({ source: key.source, error: errorMessage(err) });
  }
};

const Body = z.object({ key: z.string().trim().regex(/^sk-or-[\w-]{20,200}$/, "That doesn't look like an OpenRouter key (they start with sk-or-)").nullable() });

/** Saves the assistant's own key (checked with OpenRouter first), or null to use Open Sell's. The site republishes. */
export const POST: APIRoute = async ({ request }) => {
  const { storefront } = await getContext();
  try {
    const { key } = Body.parse(await request.json());
    if (key) await checkKey(key);
    await storefront.assistantKey.save(key);
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
