import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiteStyles } from "./site-styles.ts";

const page = `<html><body><header class="site-header">nav</header><main id="main"><div class="page-blocks">
<section id="hero" class="hero" data-astro-cid-abc><div class="container"><h1 class="display hero__headline" data-astro-cid-abc>Sneakers</h1></div>
<figure class="sheet media hero__media" data-astro-cid-abc><div class="media__img"><img src="/_emdash/api/media/file/x.jpg" srcset="a 1x, b 2x" alt=""></div></figure></section>
<section class="section sr-products"><div class="container"><h2>Featured</h2><div><section class="nested">x</section></div></div></section>
</div></main><script>alert(1)</script></body></html>`;

describe("SiteStyles", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("writes valid CSS and rejects unsafe or broken stylesheets", () => {
    const dir = mkdtempSync(join(tmpdir(), "sr-"));
    const styles = new SiteStyles(dir, "http://site");
    styles.set("#hero .hero__media::after { content: ''; position: absolute; inset: 0; }");
    expect(readFileSync(join(dir, "public/storerig/custom.css"), "utf8")).toContain("#hero .hero__media::after");
    expect(styles.get()).toContain("inset: 0");
    expect(() => styles.set("a { color: red;")).toThrow("braces");
    expect(() => styles.set('@import url("https://evil.example/x.css");')).toThrow("@import");
    expect(() => styles.set("</style><script>alert(1)</script>")).toThrow("plain CSS");
  });

  it("outlines a page's top-level sections and shows one section's cleaned markup", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(page)));
    const styles = new SiteStyles(mkdtempSync(join(tmpdir(), "sr-")), "http://site");
    const outline = (await styles.inspect("/")) as { sections: { index: number; id: string | null; class: string | null; contains: string }[] };
    expect(outline.sections).toEqual([
      { index: 0, id: "hero", class: "hero", contains: 'heading "Sneakers", 1 image' },
      { index: 1, id: null, class: "section sr-products", contains: 'heading "Featured"' },
    ]);
    const hero = (await styles.inspect("/", "hero")) as { markup: string };
    expect(hero.markup).toContain('<figure class="sheet media hero__media">');
    expect(hero.markup).not.toMatch(/data-astro-cid|srcset|alert/);
  });
});
