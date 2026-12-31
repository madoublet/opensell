import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SiteStore } from "@opensell/site";
import { CodeConflictError, CodeFiles, CodeInvalidError } from "./code-files.ts";

async function files() {
  const store = new SiteStore(join(await mkdtemp(join(tmpdir(), "os-code-")), "site"));
  await store.ensure({ title: "Sole Rotation" });
  await store.savePage({ slug: "about", title: "About", description: "", sections: [{ id: "hero", type: "custom", html: "<h1>Hi</h1>" }] });
  return { store, code: new CodeFiles(store) };
}

describe("Code editor files", () => {
  it("lists the site's files, with custom sections as their own HTML files", async () => {
    const { code } = await files();
    const list = await code.list();
    expect(list[0]).toMatchObject({ path: "site.json", kind: "json" });
    expect(list.map((f) => f.path)).toEqual(expect.arrayContaining(["pages/home.json", "pages/about.json", "pages/about/hero.html"]));
  });

  it("saves only valid files, and never over someone else's change", async () => {
    const { store, code } = await files();
    const site = await code.read("site.json");
    const edited = site.content.replace('"Sole Rotation"', '"Sole Rotation Co."');
    await code.write("site.json", edited, site.version);
    expect((await store.getSite()).title).toBe("Sole Rotation Co.");

    await expect(code.write("site.json", "{ nope", null)).rejects.toThrow(/valid JSON/);
    await expect(code.write("site.json", JSON.stringify({ ...JSON.parse(edited), title: "" }), null)).rejects.toThrow(/title/);
    await expect(code.write("site.json", edited, site.version)).rejects.toBeInstanceOf(CodeConflictError); // stale version

    const html = await code.read("pages/about/hero.html");
    expect(html.content).toBe("<h1>Hi</h1>");
    await code.write("pages/about/hero.html", "<h1>Hello</h1>", html.version);
    expect((await store.getPage("about"))!.sections[0]).toMatchObject({ html: "<h1>Hello</h1>" });

    const about = await code.read("pages/about.json");
    await expect(code.write("pages/about.json", about.content.replace('"slug": "about"', '"slug": "elsewhere"'), about.version)).rejects.toThrow(/must stay "about"/);
  });

  it("creates and deletes pages, and refuses paths outside the site", async () => {
    const { store, code } = await files();
    await code.create("pages/our-story.json");
    expect((await store.getPage("our-story"))!.title).toBe("Our story");
    await expect(code.create("pages/shop.json")).rejects.toThrow(/used by the store/);
    await code.remove("pages/about/hero.html");
    expect((await store.getPage("about"))!.sections).toEqual([]);
    await code.remove("pages/our-story.json");
    expect(await store.getPage("our-story")).toBeNull();
    for (const bad of ["../.env", "pages/../../x.json", ".opensell/publish.json", "media/../site.json"]) await expect(code.read(bad)).rejects.toBeInstanceOf(CodeInvalidError);
    expect(code.schemas().page).toMatchObject({ type: "object" });
  });
});
