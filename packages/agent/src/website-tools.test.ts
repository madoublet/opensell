import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SiteStore } from "@opensell/site";
import { websiteTools } from "./website-tools.ts";

describe("website tools", () => {
  it("can be called several at once (as models do) without losing or mangling changes", async () => {
    const store = new SiteStore(join(await mkdtemp(join(tmpdir(), "os-wt-")), "site"));
    await store.ensure({ title: "Sole Rotation" });
    const tools = new Map(websiteTools({ store, pageUrl: (s) => `/${s}` }).map((t) => [t.name, t]));
    const add = tools.get("add_section")!;
    const before = (await store.getPage("home"))!.sections.length;
    // Long and short sections, so an interleaved write would leave a stray tail behind.
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => add.run({ page: "home", section: { type: "text", heading: `Part ${i}`, body: "x".repeat(i % 2 ? 2000 : 10) } } as never)),
    );
    const raw = await readFile(join(store.dir, "pages", "home.json"), "utf8");
    expect(() => JSON.parse(raw)).not.toThrow();
    const headings = (await store.getPage("home"))!.sections.map((s) => ("heading" in s ? s.heading : null));
    expect(headings.length).toBe(before + 8);
    for (let i = 0; i < 8; i++) expect(headings).toContain(`Part ${i}`);
  });

  it("refuses custom HTML that would be unstyled on the site, and accepts Tailwind", async () => {
    const store = new SiteStore(join(await mkdtemp(join(tmpdir(), "os-wt-")), "site"));
    await store.ensure({ title: "Sole Rotation" });
    const add = websiteTools({ store, pageUrl: (s) => `/${s}` }).find((t) => t.name === "add_section")!;
    const before = (await store.getPage("home"))!.sections.length;
    const bad = `<style>.ph{display:grid}</style><div class="ph group"><h1 class="ph__word text-fg">S/R</h1></div>`;
    await expect(add.run({ page: "home", section: { type: "custom", html: bad } } as never)).rejects.toThrow(/<style> blocks are removed[\s\S]*ph, ph__word/);
    expect((await store.getPage("home"))!.sections.length).toBe(before);
    const good = `<div class="grid min-h-[80vh] grid-cols-1 md:grid-cols-[1fr_1.2fr] group"><h1 class="font-display text-[clamp(4rem,12vw,10rem)] [writing-mode:vertical-rl] text-fg group-hover:text-accent">S/R</h1></div>`;
    await add.run({ page: "home", section: { type: "custom", html: good } } as never);
    expect((await store.getPage("home"))!.sections.length).toBe(before + 1);
  });
});
