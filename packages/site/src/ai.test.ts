import { describe, expect, it } from "vitest";
import { buildSite, handleApi, PageSchema, SiteSchema, stripeSiteCommerce, toCatalog, type ApiEnv } from "./index.ts";

const origin = "https://shop.example";
const site = SiteSchema.parse({ title: "Sole Rotation", tagline: "Limited pairs", social: ["https://instagram.com/sole"], email: "hi@shop.example" });
const home = PageSchema.parse({ slug: "home", title: "Home", sections: [{ id: "faq", type: "faq", items: [{ question: "Shipping?", answer: "3–5 days" }] }] });
const products = toCatalog(
  [
    {
      id: "prod_a",
      name: "Runner",
      description: "Light trainer",
      active: true,
      features: ["Mesh"],
      trackInventory: true,
      stock: null,
      options: [{ name: "Size", values: ["9", "10"] }],
      variants: [
        { priceId: "price_9", options: { Size: "9" }, label: "9", unitAmount: 12000, image: null, stock: 0 },
        { priceId: "price_10", options: { Size: "10" }, label: "10", unitAmount: 12000, image: null, stock: 3 },
      ],
      priceId: null,
      unitAmount: null,
      currency: "usd",
      interval: null,
      images: ["/media/runner.webp"],
    },
  ],
  "usd",
);
const ld = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));

describe("AI-ready output", async () => {
  const files = await buildSite({ site, pages: [home], products, forms: [] }, { origin });

  it("describes the store, products, shop and FAQs as schema.org JSON-LD", () => {
    const home = ld(files.get("/index.html")!);
    expect(home.map((d) => d["@type"])).toEqual(["OnlineStore", "WebSite", "FAQPage"]);
    expect(home[0]).toMatchObject({ name: "Sole Rotation", url: "https://shop.example/", sameAs: ["https://instagram.com/sole"] });
    const [group, crumbs] = ld(files.get("/products/runner/index.html")!);
    expect(group).toMatchObject({ "@type": "ProductGroup", name: "Runner", variesBy: ["https://schema.org/size"], image: ["https://shop.example/media/runner.webp"] });
    expect(group.hasVariant.map((v: { size: string; offers: { availability: string; price: string } }) => [v.size, v.offers.availability, v.offers.price])).toEqual([
      ["9", "https://schema.org/OutOfStock", "120.00"],
      ["10", "https://schema.org/LimitedAvailability", "120.00"],
    ]);
    expect(crumbs["@type"]).toBe("BreadcrumbList");
    expect(ld(files.get("/shop/index.html")!)[0]).toMatchObject({ "@type": "ItemList", itemListElement: [{ url: "https://shop.example/products/runner" }] });
  });

  it("adds canonical and social preview tags", () => {
    const page = files.get("/products/runner/index.html")!;
    expect(page).toContain('<link rel="canonical" href="https://shop.example/products/runner">');
    expect(page).toContain('<meta property="og:type" content="product">');
    expect(page).toContain('<meta property="og:image" content="https://shop.example/media/runner.webp">');
    expect(page).toContain('href="/llms.txt"');
  });

  it("publishes llms.txt, agents.md, products.json, a sitemap and robots.txt", () => {
    expect(files.get("/llms.txt")).toContain("- [Runner](https://shop.example/products/runner): $120.00. Only 3 left.");
    expect(files.get("/llms-full.txt")).toContain("- 9: $120.00, sold out");
    expect(files.get("/agents.md")).toContain("https://shop.example/cart/add/<id>");
    const json = JSON.parse(files.get("/products.json")!);
    expect(json.products[0].variants).toEqual([
      { id: "prod_a@price_9", options: { Size: "9" }, price: "$120.00", amount: 12000, available: false },
      { id: "prod_a@price_10", options: { Size: "10" }, price: "$120.00", amount: 12000, available: true },
    ]);
    expect(files.get("/sitemap.xml")).toContain("<loc>https://shop.example/products/runner</loc>");
    expect(files.get("/robots.txt")).toContain("Sitemap: https://shop.example/sitemap.xml");
    expect(files.get("/robots.txt")).not.toContain("GPTBot");
  });

  it("can keep AI crawlers out while staying open to search engines", async () => {
    const blocked = await buildSite({ site: { ...site, aiCrawlers: "block" }, pages: [home], products, forms: [] }, { origin });
    const robots = blocked.get("/robots.txt")!;
    expect(robots).toMatch(/User-agent: \*\nAllow: \//);
    expect(robots).toContain("User-agent: GPTBot\nDisallow: /");
    expect(robots).toContain("User-agent: ClaudeBot\nDisallow: /");
  });
});

describe("storefront API security", () => {
  const saved: unknown[] = [];
  const env: ApiEnv = {
    salt: "s",
    forms: async () => [{ id: "join", submitLabel: "Join", successMessage: "Thanks", consentLabel: null, fields: [{ slug: "email", label: "Email", type: "string", widget: "email", required: true }] }],
    submitForm: async (_id, values) => void saved.push(values),
    countStats: async () => {},
    countVisitor: async () => {},
  };
  const post = (body: unknown, headers: Record<string, string>) =>
    handleApi(new Request("https://shop.example/api/forms/join", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), env);
  const own = { "sec-fetch-site": "same-origin", origin: "https://shop.example", "x-opensell-site": "1" };

  it("refuses writes from other sites, without the site's header, or without an origin", async () => {
    expect((await post({ email: "a@b.co" }, { ...own, "sec-fetch-site": "cross-site", origin: "https://evil.example" }))!.status).toBe(403);
    expect((await post({ email: "a@b.co" }, { ...own, "sec-fetch-site": "", origin: "https://evil.example" }))!.status).toBe(403);
    expect((await post({ email: "a@b.co" }, { "sec-fetch-site": "same-origin", origin: "https://shop.example" }))!.status).toBe(403);
    expect((await post({ email: "a@b.co" }, { "x-opensell-site": "1" }))!.status).toBe(403);
    expect(saved).toEqual([]);
  });

  it("accepts the site's own submissions, drops honeypot ones, and caps body size", async () => {
    expect((await post({ email: "a@b.co" }, own))!.status).toBe(200);
    expect((await post({ email: "bot@b.co", _hp: "https://spam" }, own))!.status).toBe(200);
    expect(saved).toEqual([{ email: "a@b.co" }]);
    expect((await post({ email: "a@b.co", junk: "x".repeat(40_000) }, own))!.status).toBe(413);
  });

  it("rate limits when the host says so", async () => {
    const limited = await handleApi(
      new Request("https://shop.example/api/forms/join", { method: "POST", headers: { "content-type": "application/json", ...own }, body: "{}" }),
      { ...env, allow: async () => false },
    );
    expect(limited!.status).toBe(429);
  });
});

describe("thank-you page", () => {
  const session = (created: number) => ({
    id: "cs_test_a1b2c3d4e5f6g7h8",
    status: "complete",
    created,
    currency: "usd",
    mode: "payment",
    amount_subtotal: 24000,
    amount_total: 25500,
    total_details: { amount_shipping: 1500, amount_tax: 0, amount_discount: 0 },
    customer_details: { email: "ann@example.com", name: "Ann Lee", address: { line1: "1 Secret St" } },
    line_items: { data: [{ description: "Runner (10)", quantity: 2, amount_total: 24000, price: { product: { images: ["https://img/runner.jpg"] } } }] },
  });
  const env = { commerce: stripeSiteCommerce({ secretKey: "sk_test_x" }), salt: "s", forms: async () => [], submitForm: async () => {}, countStats: async () => {}, countVisitor: async () => {} } satisfies ApiEnv;
  const get = (id: string) => handleApi(new Request(`https://shop.example/api/order/${id}`), env);

  it("returns the receipt (and nothing more) for a recent completed checkout", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => Response.json(session(Math.floor(Date.now() / 1000) - 60))) as typeof fetch;
    try {
      const res = await get("cs_test_a1b2c3d4e5f6g7h8");
      const body = await res!.json();
      expect(body).toEqual({
        number: "E5F6G7H8",
        date: expect.any(String),
        status: "confirmed",
        shippedAt: null,
        trackingUrl: null,
        partlyRefunded: false,
        email: "ann@example.com",
        firstName: "Ann",
        currency: "usd",
        subscription: false,
        items: [{ name: "Runner (10)", quantity: 2, amount: 24000, image: "https://img/runner.jpg" }],
        subtotal: 24000,
        shipping: 1500,
        tax: 0,
        discount: 0,
        total: 25500,
      });
      expect(JSON.stringify(body)).not.toContain("Secret St");
      globalThis.fetch = (async () => Response.json(session(Math.floor(Date.now() / 1000) - 2 * 86_400))) as typeof fetch;
      expect((await get("cs_test_a1b2c3d4e5f6g7h8"))!.status).toBe(404); // older than a day
      expect((await get("not-a-session"))!.status).toBe(404);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("sends Stripe back to the thank-you page with the session, and keeps it out of search", async () => {
    let sent = "";
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (String(url).includes("/checkout/sessions")) {
        sent = String(init?.body);
        return Response.json({ url: "https://checkout.stripe.com/x" });
      }
      return Response.json({ id: "prod_a", name: "Runner", images: [], active: true, default_price: { id: "price_a", unit_amount: 100, currency: "usd", active: true, recurring: null } });
    }) as typeof fetch;
    try {
      const res = await handleApi(
        new Request("https://shop.example/api/checkout", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "https://shop.example", "x-opensell-site": "1" }, body: JSON.stringify({ lines: [{ id: "prod_a", quantity: 1 }] }) }),
        { ...env, siteUrl: "https://shop.example" },
      );
      expect(res!.status).toBe(200);
      const params = new URLSearchParams(sent);
      expect(params.get("success_url")).toBe("https://shop.example/thank-you?session_id={CHECKOUT_SESSION_ID}");
      // A short order number, on the session and the payment (whose description is on Stripe's receipt).
      const number = params.get("metadata[opensell_order]")!;
      expect(number).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
      expect(params.get("payment_intent_data[description]")).toBe(`Order ${number}`);
    } finally {
      globalThis.fetch = real;
    }
    const files = await buildSite({ site, pages: [home], products, forms: [] }, { origin });
    expect(files.get("/thank-you/index.html")).toContain('<meta name="robots" content="noindex">');
    expect(files.get("/sitemap.xml")).not.toContain("thank-you");
  });

  it("asks for a shipping address in the store's countries, only when something in the cart ships", async () => {
    const real = globalThis.fetch;
    const checkout = async (shippable: boolean | null, shipTo: string[]) => {
      let sent = "";
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (String(url).includes("/checkout/sessions")) return ((sent = String(init?.body)), Response.json({ url: "https://checkout.stripe.com/x" }));
        return Response.json({ id: "prod_a", name: "Runner", images: [], active: true, shippable, default_price: { id: "price_a", unit_amount: 100, currency: "usd", active: true, recurring: null } });
      }) as typeof fetch;
      await handleApi(
        new Request("https://shop.example/api/checkout", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "https://shop.example", "x-opensell-site": "1" }, body: JSON.stringify({ lines: [{ id: "prod_a", quantity: 1 }] }) }),
        { ...env, shipTo },
      );
      return new URLSearchParams(sent).getAll("shipping_address_collection[allowed_countries][0]").concat(new URLSearchParams(sent).getAll("shipping_address_collection[allowed_countries][1]"));
    };
    try {
      expect(await checkout(true, ["US", "CA"])).toEqual(["US", "CA"]);
      expect(await checkout(null, ["US"])).toEqual(["US"]); // not marked either way: treat as shipped
      expect(await checkout(false, ["US"])).toEqual([]); // a service or download
      expect(await checkout(true, [])).toEqual([]); // the store hasn't set countries
    } finally {
      globalThis.fetch = real;
    }
  });

  it("lets shoppers enter discount codes when the store allows them", async () => {
    const real = globalThis.fetch;
    const checkout = async (promoCodes: boolean) => {
      let sent = "";
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (String(url).includes("/checkout/sessions")) return ((sent = String(init?.body)), Response.json({ url: "https://checkout.stripe.com/x" }));
        return Response.json({ id: "prod_a", name: "Runner", images: [], active: true, default_price: { id: "price_a", unit_amount: 100, currency: "usd", active: true, recurring: null } });
      }) as typeof fetch;
      await handleApi(
        new Request("https://shop.example/api/checkout", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "https://shop.example", "x-opensell-site": "1" }, body: JSON.stringify({ lines: [{ id: "prod_a", quantity: 1 }] }) }),
        { ...env, promoCodes },
      );
      return new URLSearchParams(sent).get("allow_promotion_codes");
    };
    try {
      expect(await checkout(true)).toBe("true");
      expect(await checkout(false)).toBeNull();
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("find your order", () => {
  const shipped = {
    id: "cs_test_zzzzzzzzzzzz",
    status: "complete",
    created: 1_700_000_000,
    currency: "usd",
    mode: "payment",
    amount_subtotal: 12000,
    amount_total: 12000,
    metadata: { opensell_order: "7KQ2M9XA", opensell_shipped_at: "2026-12-20T10:00:00.000Z", opensell_tracking_url: "https://track.example/1Z" },
    customer_details: { email: "ann@example.com", name: "Ann Lee", address: { line1: "1 Secret St" } },
    line_items: { data: [{ description: "Runner (10)", quantity: 1, amount_total: 12000, price: { product: { images: [] } } }] },
  };
  const env = { commerce: stripeSiteCommerce({ secretKey: "sk_test_x" }), salt: "s", forms: async () => [], submitForm: async () => {}, countStats: async () => {}, countVisitor: async () => {} } satisfies ApiEnv;
  const lookup = (body: object, extra: Partial<ApiEnv> = {}) =>
    handleApi(
      new Request("https://shop.example/api/orders/lookup", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "https://shop.example", "x-opensell-site": "1" }, body: JSON.stringify(body) }),
      { ...env, ...extra },
    );

  it("finds an order by email and order number, with its shipping status, and nothing private", async () => {
    const real = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (url: string) => {
      asked.push(String(url));
      return String(url).includes("/checkout/sessions?") ? Response.json({ data: [{ ...shipped, id: "cs_test_other", metadata: { opensell_order: "AAAAAAAA" } }, shipped] }) : Response.json(shipped);
    }) as typeof fetch;
    try {
      const res = await lookup({ email: " Ann@Example.com ", number: "#7kq2m9xa" });
      const body = await res!.json();
      expect(body).toMatchObject({ number: "7KQ2M9XA", status: "shipped", shippedAt: "2026-12-20T10:00:00.000Z", trackingUrl: "https://track.example/1Z", items: [{ name: "Runner (10)" }] });
      expect(JSON.stringify(body)).not.toContain("Secret St");
      expect(asked[0]).toContain("customer_details%5Bemail%5D=Ann%40Example.com");
      // Wrong number, or a malformed one: the same "not found", and a bad number never reaches Stripe.
      expect((await lookup({ email: "ann@example.com", number: "BBBBBBBB" }))!.status).toBe(404);
      const before = asked.length;
      expect((await lookup({ email: "ann@example.com", number: "x" }))!.status).toBe(404);
      expect(asked.length).toBe(before);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("is rate limited and needs Turnstile when spam protection is on", async () => {
    expect((await lookup({ email: "a@b.co", number: "7KQ2M9XA" }, { allow: async (kind) => kind !== "lookup" }))!.status).toBe(429);
    const real = globalThis.fetch;
    globalThis.fetch = (async () => Response.json({ success: false })) as typeof fetch;
    try {
      expect((await lookup({ email: "a@b.co", number: "7KQ2M9XA" }, { turnstileSecret: "secret" }))!.status).toBe(400);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("browser icon", () => {
  it("uses the uploaded icons, or the store's initial in the theme's button colours", async () => {
    const withIcon = await buildSite({ site: { ...site, favicon: { icon: "/media/favicon-32.png", appleTouch: "/media/apple-touch-icon.png" } }, pages: [home], products, forms: [] }, { origin });
    const page = withIcon.get("/index.html")!;
    expect(page).toContain('<link rel="icon" type="image/png" sizes="32x32" href="/media/favicon-32.png">');
    expect(page).toContain('<link rel="apple-touch-icon" href="/media/apple-touch-icon.png">');
    const plain = (await buildSite({ site: { ...site, theme: "bold" }, pages: [home], products, forms: [] }, { origin })).get("/index.html")!;
    const href = decodeURIComponent(/<link rel="icon" href="data:image\/svg\+xml,([^"]+)"/.exec(plain)![1]!);
    expect(href).toContain('fill="#0b0b0b"'); // Bold's button colour
    expect(href).toContain('fill="#d4ff3a"'); // and its button text
    expect(href).toContain(">S</text>");
  });
});

describe("Turnstile spam protection", () => {
  const formPage = PageSchema.parse({ slug: "join", title: "Join", sections: [{ id: "f", type: "form", formId: "join" }] });
  const forms = [{ id: "join", submitLabel: "Join", successMessage: "Thanks", consentLabel: null, fields: [{ slug: "email", label: "Email", type: "string", widget: "email", required: true }] }];
  const on = { ...site, turnstile: { enabled: true, siteKey: "0x4AAAAAAAREALKEY" } };

  it("adds the check to forms and Cloudflare's script only where there's a form; the preview uses the test key", async () => {
    const live = await buildSite({ site: on, pages: [home, formPage], products, forms }, { origin });
    expect(live.get("/join/index.html")).toContain('class="cf-turnstile" data-sitekey="0x4AAAAAAAREALKEY"');
    expect(live.get("/join/index.html")).toContain('src="https://challenges.cloudflare.com/turnstile/v0/api.js"');
    expect(live.get("/index.html")).not.toContain("challenges.cloudflare.com");
    const preview = await buildSite({ site: on, pages: [formPage], products, forms }, { base: "/site" });
    expect(preview.get("/join/index.html")).toContain('data-sitekey="1x00000000000000000000AA"');
    const off = await buildSite({ site, pages: [formPage], products, forms }, { origin });
    expect(off.get("/join/index.html")).not.toContain("cf-turnstile");
  });

  it("refuses submissions without a token Cloudflare accepts", async () => {
    const saved: unknown[] = [];
    const env: ApiEnv = { salt: "s", turnstileSecret: "secret", forms: async () => forms, submitForm: async (_id, v) => void saved.push(v), countStats: async () => {}, countVisitor: async () => {} };
    const own = { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "https://shop.example", "x-opensell-site": "1" };
    const post = (body: unknown) => handleApi(new Request("https://shop.example/api/forms/join", { method: "POST", headers: own, body: JSON.stringify(body) }), env);
    const real = globalThis.fetch;
    let verdict = false;
    const asked: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      asked.push(String(url));
      expect(new URLSearchParams(String(init?.body)).get("secret")).toBe("secret");
      return Response.json({ success: verdict });
    }) as typeof fetch;
    try {
      expect((await post({ email: "a@b.co" }))!.status).toBe(400); // no token: Cloudflare isn't even asked
      expect(asked).toEqual([]);
      expect((await post({ email: "a@b.co", "cf-turnstile-response": "bad" }))!.status).toBe(400);
      verdict = true;
      expect((await post({ email: "a@b.co", "cf-turnstile-response": "good" }))!.status).toBe(200);
      expect(asked).toEqual(["https://challenges.cloudflare.com/turnstile/v0/siteverify", "https://challenges.cloudflare.com/turnstile/v0/siteverify"]);
      expect(saved).toEqual([{ email: "a@b.co" }]); // the token isn't saved with the record
    } finally {
      globalThis.fetch = real;
    }
  });
});
