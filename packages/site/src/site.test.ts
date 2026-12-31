import { describe, expect, it } from "vitest";
import { buildSite, PageSchema, sanitizeHtml, SiteSchema, toCatalog } from "./index.ts";

const site = SiteSchema.parse({ title: "Sole <Rotation>", theme: "bold", announcement: "Free shipping", brand: { primary: "#e11d48" }, navigation: { header: [{ label: "Shop", href: "/shop" }] } });
const home = PageSchema.parse({
  slug: "home",
  title: "Home",
  sections: [
    { id: "promo", type: "promo", heading: "Drop <b>Friday</b>", layout: "centered" },
    { id: "grid", type: "products", heading: "New" },
    { id: "own", type: "custom", html: `<div class="grid-cols-7" onclick="x()"><script>alert(1)</script>hi</div>` },
  ],
});
const products = toCatalog(
  [
    { id: "prod_a", name: "Runner", description: null, active: true, features: [], trackInventory: true, stock: null, options: [{ name: "Size", values: ["9", "10"] }], variants: [{ priceId: "price_9", options: { Size: "9" }, label: "9", unitAmount: 12000, image: null, stock: 0 }, { priceId: "price_10", options: { Size: "10" }, label: "10", unitAmount: 12000, image: null, stock: 2 }], priceId: null, unitAmount: null, currency: "usd", interval: null, images: [] },
    { id: "prod_b", name: "Runner", description: "Again", active: true, features: [], trackInventory: false, stock: null, options: [], variants: [], priceId: "price_b", unitAmount: 500, currency: "usd", interval: null, images: [] },
    { id: "prod_c", name: "Gone", description: null, active: false, features: [], trackInventory: false, stock: null, options: [], variants: [], priceId: "price_c", unitAmount: 1, currency: "usd", interval: null, images: [] },
  ],
  "usd",
);

describe("site build", () => {
  it("gives products unique URLs and leaves out inactive ones", () => {
    expect(products.map((p) => p.slug)).toEqual(["runner", "runner-prod_b"]);
  });

  it("renders every page, escapes content, sanitises custom HTML, and compiles only used classes with the theme", async () => {
    const files = await buildSite({ site, pages: [home], products, forms: [] });
    const keys = [...files.keys()].sort().map((k) => k.replace(/\.[0-9a-f]{10}\./, ".<hash>."));
    expect(keys).toEqual([
      "/404.html",
      "/agents.md",
      "/assets/site.<hash>.css",
      "/assets/store.<hash>.js",
      "/index.html",
      "/llms-full.txt",
      "/llms.txt",
      "/orders/index.html",
      "/products.json",
      "/products/runner-prod_b/index.html",
      "/products/runner/index.html",
      "/robots.txt",
      "/search.json",
      "/search/index.html",
      "/shop/index.html",
      "/sitemap.xml",
      "/thank-you/index.html",
    ]);
    const index = files.get("/index.html")!;
    expect(index).toContain("Drop &lt;b&gt;Friday&lt;/b&gt;");
    expect(index).toContain("Sole &lt;Rotation&gt;");
    expect(index).not.toContain("<script>alert");
    expect(index).not.toContain("onclick");
    const cssPath = /href="(\/assets\/site\.[0-9a-f]{10}\.css)"/.exec(index)![1]!;
    expect(index).toMatch(/src="\/assets\/store\.[0-9a-f]{10}\.js"/);
    const css = files.get(cssPath)!;
    expect(css).toContain("grid-cols-7"); // a class only the custom section uses
    expect(css).not.toContain("grid-cols-11"); // nothing unused
    expect(css).toContain("#e11d48"); // brand colour over the theme
    expect(css).toMatch(/Anton/); // the Bold theme's fonts
    expect(css).toMatch(/text-transform:uppercase/); // and its uppercase headlines
    expect(files.get("/products/runner/index.html")).toContain('"stock":0');
    const search = JSON.parse(files.get("/search.json")!) as { kind: string; title: string; url: string; text: string }[];
    expect(search.filter((e) => e.kind === "product").map((e) => e.url)).toEqual(["/products/runner", "/products/runner-prod_b"]);
    const page = search.find((e) => e.kind === "page")!;
    expect(page.url).toBe("/");
    expect(page.text).toContain("Friday"); // headings
    expect(page.text).toMatch(/\bhi\b/); // custom HTML is reduced to its words…
    expect(page.text).not.toMatch(/grid-cols-7|alert/); // …without tags or scripts
    expect(index).toContain('href="/search"');
    expect(files.get("/search/index.html")).toContain('<meta name="robots" content="noindex">');
    expect(index).not.toContain("data-os-chat");
    const withChat = await buildSite({ site: { ...site, assistant: { ...site.assistant, enabled: true, name: "Sole <helper>" } }, pages: [home], products, forms: [] });
    expect(withChat.get("/index.html")).toContain("data-os-chat");
    expect(withChat.get("/index.html")).toContain("Sole &lt;helper&gt;");
  });

  it("serves a preview under a base path", async () => {
    const files = await buildSite({ site, pages: [home], products, forms: [] }, { base: "/site" });
    const index = files.get("/index.html")!;
    expect(index).toContain('href="/site/shop"');
    expect(index).toMatch(/href="\/site\/assets\/site\.[0-9a-f]{10}\.css"/);
    expect(index).toContain('"base":"/site"');
  });
});

describe("sanitizeHtml", () => {
  it("strips anything that could run code", () => {
    const html = sanitizeHtml(`<div onclick="steal()"><script>alert(1)</script><a href="javascript:alert(1)">x</a><iframe src="https://e.x"></iframe><img src="/a.jpg" onerror="x()" alt=""><style>body{}</style><p>ok</p></div>`);
    expect(html).toBe(`<div><a href="#">x</a><img src="/a.jpg" alt=""><p>ok</p></div>`);
  });
});

describe("app islands", () => {
  it("draws an app's blocks in theme tokens on product pages and in app sections, and leaves out missing renders", async () => {
    const withIslands = { ...site, productIslands: [{ app: "com.example.reviews", island: "product-reviews" }] };
    const page = PageSchema.parse({ slug: "reviews", title: "Reviews", sections: [{ id: "wall", type: "app", app: "com.example.reviews", island: "reviews-wall" }] });
    const islands = new Map([
      ["com.example.reviews/product-reviews/prod_a", { format: "blocks" as const, blocks: [{ type: "heading" as const, text: "Reviews <3", level: 2 as const }, { type: "rating" as const, value: 4.5, count: 2 }, { type: "list" as const, items: [{ text: "Love <b>them</b>", rating: 5 }] }] }],
      ["com.example.reviews/reviews-wall", { format: "html" as const, html: `<p style="color:red" onclick="x()">Hi <a href="javascript:alert(1)">x</a><script>alert(1)</script></p>` }],
    ]);
    const files = await buildSite({ site: withIslands, pages: [home, page], products, forms: [], islands });
    const runner = files.get("/products/runner/index.html")!;
    expect(runner).toContain('data-os-island="com.example.reviews/product-reviews"');
    expect(runner).toContain("Reviews &lt;3");
    expect(runner).toContain("Love &lt;b&gt;them&lt;/b&gt;");
    expect(runner).toContain('aria-label="4.5 out of 5"');
    expect(files.get("/products/runner-prod_b/index.html")).not.toContain("data-os-island"); // no render for this product yet
    const wall = files.get("/reviews/index.html")!;
    expect(wall).toContain("Hi ");
    expect(wall).not.toMatch(/style="color|onclick|javascript:|<script>alert/);
  });
});

describe("header", () => {
  it("has search, an account icon for finding orders, and the cart", async () => {
    const files = await buildSite({ site, pages: [home], products, forms: [] });
    const header = files.get("/index.html")!.match(/<header[\s\S]*?<\/header>/)![0];
    expect(header).toContain('href="/search"');
    expect(header).toContain('href="/orders" class="p-2 text-fg" aria-label="Your orders"');
    expect(header).toContain("data-os-cart-open");
  });
});

describe("micro apps: custom data on the site", () => {
  const collections = {
    reviews: {
      slug: "reviews",
      label: "Reviews",
      labelSingular: "Review",
      fields: [
        { slug: "name", label: "Name", type: "string" },
        { slug: "product", label: "Product", type: "string", widget: "product" },
        { slug: "rating", label: "Rating", type: "select", options: ["1", "2", "3", "4", "5"] },
        { slug: "body", label: "Review", type: "text" },
      ],
      records: [
        { id: "r1", createdAt: "2026-12-01T00:00:00.000Z", values: { name: "Ana", product: "prod_b", rating: "5", body: "Love them <script>alert(1)</script>" } },
        { id: "r2", createdAt: "2026-12-02T00:00:00.000Z", values: { name: "Bo", product: "prod_b", rating: "4", body: "Comfy" } },
        { id: "r3", createdAt: "2026-12-03T00:00:00.000Z", values: { name: "Cy", product: "prod_a", rating: "2", body: "Runs small" } },
      ],
    },
  };
  const form = { id: "review", submitLabel: "Send review", successMessage: "Thanks!", consentLabel: null, fields: [{ slug: "name", label: "Name", type: "string", required: true }, { slug: "product", label: "Product", type: "string", widget: "product", required: true }] };
  const reviewsSection = { id: "reviews", type: "records", app: "reviews", heading: "Reviews", layout: "reviews", show: { rating: "rating", body: "body", meta: ["name"] }, productField: "product" };
  const withApps = SiteSchema.parse({ ...site, wishlist: { enabled: true }, productSections: [reviewsSection, { id: "review-form", type: "form", formId: "review", heading: "Write a review" }] });
  const wall = PageSchema.parse({ slug: "reviews", title: "Reviews", sections: [{ ...reviewsSection, id: "all", productField: undefined, layout: "cards", show: { title: "name", body: "body", meta: ["product"] } }, { id: "f", type: "form", formId: "review" }] });

  it("shows each product its own approved reviews, with stars in structured data, and escapes what visitors wrote", async () => {
    const files = await buildSite({ site: withApps, pages: [home, wall], products, forms: [form], collections });
    const b = files.get("/products/runner-prod_b/index.html")!;
    expect(b).toContain("4.5");
    expect(b).toContain("from 2 reviews");
    expect(b).toContain("Comfy");
    expect(b).not.toContain("Runs small"); // another product's review
    expect(b).not.toContain("<script>alert(1)</script>");
    expect(b).toContain("&lt;script&gt;");
    expect(b).toMatch(/"aggregateRating":\{"@type":"AggregateRating","ratingValue":4\.5,"reviewCount":2/);
    // The review form knows which product it's on.
    expect(b).toContain('<input type="hidden" name="product" value="prod_b">');

    // A page of every review, where the shopper picks the product.
    const page = files.get("/reviews/index.html")!;
    expect(page).toContain("Runs small");
    expect(page).toMatch(/<option value="prod_a">Runner<\/option>/);
    expect(page).toContain('href="/products/runner"'); // product fields link to the product

    // Wishlist: a header button opening the slide-out panel, and a heart on product pages.
    expect(b).toContain("data-os-wish-open");
    expect(b).toContain("data-os-wishlist");
    expect(b).toContain('data-os-wish="/products/runner-prod_b"');
  });

  it("leaves them out when the app doesn't publish", async () => {
    const files = await buildSite({ site: withApps, pages: [home], products, forms: [form] });
    expect(files.get("/products/runner/index.html")).toContain("Nothing here yet.");
    expect(files.get("/products/runner/index.html")).not.toContain("aggregateRating");
  });
});

describe("built-in reviews", () => {
  const collections = {
    store_reviews: {
      slug: "store_reviews",
      label: "Reviews",
      labelSingular: "Review",
      fields: [
        { slug: "name", label: "Name", type: "string" },
        { slug: "product", label: "Product", type: "string", widget: "product" },
        { slug: "rating", label: "Rating", type: "select", options: ["5", "4", "3", "2", "1"] },
        { slug: "title", label: "Title", type: "string" },
        { slug: "body", label: "Review", type: "text" },
      ],
      records: [
        { id: "1", createdAt: "2026-12-01T00:00:00.000Z", values: { name: "Ana", product: "prod_b", rating: "5", title: "Perfect", body: "Great" } },
        { id: "2", createdAt: "2026-12-02T00:00:00.000Z", values: { name: "Bo", product: "prod_b", rating: "3", title: null, body: "Okay" } },
      ],
    },
  };
  const form = {
    id: "store-reviews",
    submitLabel: "Post review",
    successMessage: "Thanks!",
    consentLabel: null,
    fields: [
      { slug: "name", label: "Name", type: "string", required: true },
      { slug: "email", label: "Email", type: "string", widget: "email", required: true },
      { slug: "rating", label: "Rating", type: "select", options: ["5", "4", "3", "2", "1"], required: true },
      { slug: "body", label: "Review", type: "text", required: true },
      { slug: "product", label: "Product", type: "string", widget: "product", required: true },
    ],
  };

  it("puts stars, approved reviews and a spam-checked review form on product pages", async () => {
    const on = SiteSchema.parse({ ...site, reviews: { enabled: true }, turnstile: { enabled: true, siteKey: "0x4AAAA" } });
    const files = await buildSite({ site: on, pages: [home], products, forms: [form], collections });
    const b = files.get("/products/runner-prod_b/index.html")!;
    expect(b).toContain('href="#reviews"'); // the summary under the price
    expect(b).toContain("4.0</span> · 2 reviews");
    expect(b).toContain('id="reviews"');
    expect(b).toContain("Perfect");
    expect(b).toContain("Write a review");
    expect(b).toMatch(/type="radio"[^>]*name="rating"[^>]*value="5"/); // tap-to-rate stars
    expect(b).toContain('<input type="hidden" name="product" value="prod_b">');
    expect(b).toContain('class="cf-turnstile"'); // Turnstile checks every review when it's on
    expect(b).toContain("challenges.cloudflare.com/turnstile");
    expect(b).toContain('"aggregateRating"');
    // Another product has none yet, so no summary, but it can still be reviewed.
    const a = files.get("/products/runner/index.html")!;
    expect(a).not.toContain('href="#reviews"');
    expect(a).toContain("No reviews yet");
  });

  it("is off by default", async () => {
    const files = await buildSite({ site, pages: [home], products, forms: [form], collections });
    expect(files.get("/products/runner-prod_b/index.html")).not.toContain('id="reviews"');
  });
});
