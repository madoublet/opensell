import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, openSqlite } from "@opensell/data";
import { SiteStore } from "@opensell/site";
import { History, diff } from "./history.ts";

async function setup() {
  const store = new SiteStore(await mkdtemp(join(tmpdir(), "os-history-")));
  await store.ensure({ title: "Shop" });
  const db = openSqlite(":memory:");
  await migrate(db);
  return { store, history: new History({ db, store }) };
}

describe("History", () => {
  it("records what a change touched, undoes it, and redoes the undo", async () => {
    const { store, history } = await setup();
    const id = await history.begin({ label: "Make it bold", source: "agent" });
    const home = (await store.getPage("home"))!;
    await store.savePage({ ...home, sections: home.sections.slice(1) });
    await store.savePage({ slug: "lookbook", title: "Lookbook", description: "", sections: [] });
    await store.saveSite({ ...(await store.getSite()), theme: "bold", title: "Shop!" });
    const cp = await history.finish(id);
    expect(cp?.changes.map((c) => c.kind).sort()).toEqual(["page", "page-added", "settings", "theme"]);

    await history.undo(cp!.id);
    expect((await store.getPage("home"))!.sections).toHaveLength(home.sections.length);
    expect(await store.getPage("lookbook")).toBeNull();
    expect((await store.getSite()).theme).toBe("minimal");

    const [undo] = await history.list(1);
    expect(undo!.label).toBe("Undo: Make it bold");
    await history.undo(undo!.id); // redo
    expect((await store.getSite()).title).toBe("Shop!");
    expect(await store.getPage("lookbook")).not.toBeNull();
  });

  it("drops checkpoints for changes that touched nothing", async () => {
    const { history } = await setup();
    expect(await history.finish(await history.begin({ label: "Just a question", source: "agent" }))).toBeNull();
    expect(await history.list()).toEqual([]);
  });

  it("treats snapshots from the previous website as no change", () => {
    expect(diff({ pages: [], settings: {} } as never, { pages: [], settings: {} } as never)).toEqual([]);
  });
});
