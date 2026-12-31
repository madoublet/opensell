import type { Page, Section } from "@opensell/site";
import type { StoreContext } from "./server.ts";

/** What removing a custom data app takes with it: its records, the website forms that save into it, and the website sections that show them. */
export interface AppRemoval {
  label: string;
  records: number;
  forms: string[];
  places: string[]; // "the Home page", "every product page"
}

async function plan(c: StoreContext, slug: string) {
  const app = await c.apps.get(slug);
  if (!app) throw new Error("That app doesn't exist");
  if (app.managed) throw new Error(`${app.label} is built into Open Sell; turn it off in Settings instead`);
  const forms = (await c.forms.list()).filter((f) => f.app === slug);
  const formIds = new Set(forms.map((f) => f.id));
  const uses = (s: Section) => (s.type === "form" && formIds.has(s.formId)) || (s.type === "records" && s.app === slug);
  const store = c.storefront.store;
  const pages = (await store.listPages()).filter((p) => p.sections.some(uses));
  const site = await store.getSite();
  const onProducts = site.productSections.some(uses);
  const records = (await c.apps.matchingIds(slug, {})).length + (await c.apps.matchingIds(slug, { archived: true })).length;
  return { app, forms, uses, pages, onProducts, records };
}

export async function previewAppRemoval(c: StoreContext, slug: string): Promise<AppRemoval> {
  const p = await plan(c, slug);
  return {
    label: p.app.label,
    records: p.records,
    forms: p.forms.map((f) => f.id),
    places: [...p.pages.map((page: Page) => `the ${page.title} page`), ...(p.onProducts ? ["every product page"] : [])],
  };
}

/**
 * Deletes the app and its records, its website forms, and the sections that used them (one History
 * checkpoint, so the website part can be undone; the records can't come back).
 */
export async function removeApp(c: StoreContext, slug: string): Promise<void> {
  const p = await plan(c, slug);
  const store = c.storefront.store;
  const checkpointId = await c.history.begin({ label: `Removed ${p.app.label}`, source: "settings" });
  try {
    await store.exclusive(async () => {
      for (const page of p.pages) {
        const fresh = await store.getPage(page.slug);
        if (fresh) await store.savePage({ ...fresh, sections: fresh.sections.filter((s) => !p.uses(s)) });
      }
      if (p.onProducts) {
        const site = await store.getSite();
        await store.saveSite({ ...site, productSections: site.productSections.filter((s) => !p.uses(s)) });
      }
    });
    for (const f of p.forms) await c.forms.delete(f.id);
    await c.apps.delete(slug);
  } finally {
    await c.history.finish(checkpointId, ["delete_app"]);
  }
}
