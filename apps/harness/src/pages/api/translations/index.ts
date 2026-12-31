import type { APIRoute } from "astro";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** The site's languages and how much of each is translated. */
export const GET: APIRoute = async () => {
  try {
    const translator = (await getContext()).storefront.translator!;
    return json(await translator.status());
  } catch (err) {
    return json({ error: errorMessage(err) }, 500);
  }
};

/** Translate everything that's missing now (the live site republishes when it's done). */
export const POST: APIRoute = async () => {
  try {
    const translator = (await getContext()).storefront.translator!;
    const added = await translator.sync();
    return json({ added, ...(await translator.status()) });
  } catch (err) {
    return json({ error: errorMessage(err) }, 500);
  }
};
