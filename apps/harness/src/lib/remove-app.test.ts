import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppsRepo, FormsRepo, migrate, openSqlite } from "@opensell/data";
import { SiteStore } from "@opensell/site";
import { History } from "./history.ts";
import { previewAppRemoval, removeApp } from "./remove-app.ts";
import type { StoreContext } from "./server.ts";

describe("removeApp", () => {
  it("deletes the app, its forms and the website sections that used them, keeping the rest", async () => {
    const store = new SiteStore(await mkdtemp(join(tmpdir(), "os-remove-app-")));
    await store.ensure({ title: "Shop" });
    const db = openSqlite(":memory:");
    await migrate(db);
    const apps = new AppsRepo(db);
    const forms = new FormsRepo(db, apps);
    const history = new History({ db, store });
    await apps.create({
      slug: "signups",
      label: "Sign-ups",
      labelSingular: "Sign-up",
      icon: "people",
      fields: [{ slug: "email", label: "Email", type: "string", widget: "email", required: true }],
      view: { type: "table", columns: ["email"] },
      tiles: [],
    } as never);
    await apps.createRecord("signups", { email: "a@example.com" });
    await forms.save({ id: "news", app: "signups", fields: ["email"], fixed: {} });
    const home = (await store.getPage("home"))!;
    await store.savePage({ ...home, sections: [...home.sections, { id: "join", type: "form", formId: "news" }] });
    const c = { apps, forms, history, storefront: { store } } as unknown as StoreContext;

    expect(await previewAppRemoval(c, "signups")).toEqual({ label: "Sign-ups", records: 1, forms: ["news"], places: [`the ${home.title} page`] });
    await removeApp(c, "signups");

    expect(await apps.get("signups")).toBeNull();
    expect(await forms.get("news")).toBeNull();
    expect((await store.getPage("home"))!.sections.map((s) => s.id)).toEqual(home.sections.map((s) => s.id));
    const [cp] = await history.list(1);
    expect(cp!.label).toBe("Removed Sign-ups");
    expect(cp!.external.map((e) => e.tool)).toEqual(["delete_app"]);
  });
});
