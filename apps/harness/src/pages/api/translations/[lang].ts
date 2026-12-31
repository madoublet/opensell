import type { APIRoute } from "astro";
import { z } from "zod";
import { LANGUAGE_CODES, translatableTexts, translationFits } from "@opensell/site";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** Every text one language's copy shows, with its translation (null while missing) and whether it was written by hand. */
export const GET: APIRoute = async ({ params }) => {
  const lang = LANGUAGE_CODES.find((l) => l === params.lang);
  if (!lang) return json({ error: "Unknown language" }, 404);
  try {
    const { storefront } = await getContext();
    const input = await storefront.input();
    const table = input.translations?.[lang] ?? { strings: {}, manual: [] };
    const texts = translatableTexts(input, lang);
    return json({ strings: texts.map((source) => ({ source, text: table.strings[source] ?? null, manual: table.manual.includes(source) })) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 500);
  }
};

const Body = z.object({ source: z.string().min(1).max(60000), text: z.string().max(60000).nullable() });

/** Translate one text by hand (kept even when automatic translation runs), or null to hand it back to automatic translation. */
export const PUT: APIRoute = async ({ params, request }) => {
  const lang = LANGUAGE_CODES.find((l) => l === params.lang);
  if (!lang) return json({ error: "Unknown language" }, 404);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Send { source, text }" }, 400);
  const { source, text } = parsed.data;
  if (text !== null && !translationFits(source, text)) return json({ error: "Keep the original's {placeholders}, tags, classes and links exactly as they are." }, 422);
  try {
    const { storefront } = await getContext();
    const { store } = storefront;
    await store.exclusive(async () => {
      const t = await store.getTranslations(lang);
      const strings = { ...t.strings };
      if (text === null) delete strings[source];
      else strings[source] = text;
      const manual = t.manual.filter((s) => s !== source);
      if (text !== null) manual.push(source);
      await store.saveTranslations(lang, { strings, manual });
    });
    return json({ ok: true });
  } catch (err) {
    return json({ error: errorMessage(err) }, 400);
  }
};
