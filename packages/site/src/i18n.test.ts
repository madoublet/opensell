import { describe, expect, it } from "vitest";
import { buildSite, PageSchema, SiteSchema, toCatalog, translatableTexts, translationFits } from "./index.ts";

const site = SiteSchema.parse({
  title: "Sole Rotation",
  tagline: "Sneakers, rotated",
  navigation: { header: [{ label: "About us", href: "/about" }] },
  languages: { main: "en", others: ["fr"] },
});
const home = PageSchema.parse({
  slug: "home",
  title: "Home",
  sections: [
    { id: "promo", type: "promo", heading: "New drop Friday", button: { label: "Shop now", href: "/shop" } },
    { id: "own", type: "custom", html: `<div class="p-4"><p>Hello there</p><a href="/about" class="underline">Our story</a></div>` },
  ],
});
const products = toCatalog(
  [{ id: "prod_a", name: "Runner", description: "Light and fast", active: true, features: ["Recycled sole"], trackInventory: false, stock: null, options: [{ name: "Size", values: ["S", "M"] }], variants: [{ priceId: "price_s", options: { Size: "S" }, label: "S", unitAmount: 12000, image: null, stock: null }, { priceId: "price_m", options: { Size: "M" }, label: "M", unitAmount: 13000, image: null, stock: null }], priceId: null, unitAmount: null, currency: "eur", interval: null, images: [] }],
  "eur",
);
const fr = {
  strings: {
    "New drop Friday": "Nouvelle sortie vendredi",
    "Shop now": "Acheter",
    "About us": "À propos",
    Runner: "Coureur",
    "Recycled sole": "Semelle recyclée",
    Size: "Taille",
    "Add to cart": "Ajouter au panier",
    "From {price}": "À partir de {price}",
    Subtotal: "Sous-total",
    [`<div class="p-4"><p>Hello there</p><a href="/about" class="underline">Our story</a></div>`]: `<div class="p-4"><p>Bonjour</p><a href="/about" class="underline">Notre histoire</a></div>`,
  },
  manual: [],
};

describe("languages", () => {
  it("builds a translated copy under /fr/ with its own links, search index and wording", async () => {
    const files = await buildSite({ site, pages: [home], products, forms: [], translations: { fr } }, { origin: "https://shop.example" });
    expect(files.has("/fr/index.html")).toBe(true);
    expect(files.has("/fr/products/runner/index.html")).toBe(true);
    expect(files.has("/fr/search.json")).toBe(true);
    expect(files.has("/fr/404.html")).toBe(false); // hosts serve the main one

    const en = files.get("/index.html")!;
    expect(en).toContain('<html lang="en">');
    expect(en).toContain('hreflang="fr" href="https://shop.example/fr/"');
    expect(en).not.toContain("Nouvelle sortie");

    const page = files.get("/fr/index.html")!;
    expect(page).toContain('<html lang="fr">');
    expect(page).toContain("Nouvelle sortie vendredi");
    expect(page).toContain("Notre histoire");
    expect(page).toContain('href="/fr/shop"'); // the button stays in French
    expect(page).toContain('href="/fr/about"'); // custom HTML links too
    expect(page).toContain('<link rel="canonical" href="https://shop.example/fr/">');
    expect(page).toMatch(/href="\/assets\/site\.[0-9a-f]{10}\.css"/); // files aren't prefixed
    expect(page).toContain('hreflang="en" href="https://shop.example/"'); // switcher back to English

    const product = files.get("/fr/products/runner/index.html")!;
    expect(product).toContain("Coureur");
    expect(product).toContain("Semelle recyclée");
    expect(product).toContain(">Taille</legend>");
    expect(product).toContain('value="S"'); // option values stay as Stripe has them, for the cart
    expect(product).toContain("Ajouter au panier");
    expect(product).toContain("À partir de 120,00"); // French number format
    const config = JSON.parse(/<script type="application\/json" id="os-config">(.*?)<\/script>/.exec(product)![1]!);
    expect(config).toMatchObject({ lang: "fr", prefix: "/fr", locale: "fr" });
    expect(config.ui.Subtotal).toBe("Sous-total");
    expect(files.get("/sitemap.xml")).toContain("https://shop.example/fr/products/runner");
  });

  it("lists what needs translating: content, product text and the storefront's wording", () => {
    const texts = translatableTexts({ site, pages: [home], products, forms: [] }, "fr");
    for (const t of ["New drop Friday", "Shop now", "Runner", "Light and fast", "Recycled sole", "Size", "Add to cart", "Sneakers, rotated", "Thanks, {name}!"]) expect(texts).toContain(t);
    expect(texts).not.toContain("Sole Rotation"); // the store's name stays as it is
    expect(texts).not.toContain("/shop");
    // The main language's content is shown as written: only the storefront's own wording.
    const main = translatableTexts({ site, pages: [home], products, forms: [] }, "en");
    expect(main).toContain("Add to cart");
    expect(main).not.toContain("New drop Friday");
  });

  it("rejects machine translations that would break placeholders or markup", () => {
    expect(translationFits("Only {n} left", "Plus que {n}")).toBe(true);
    expect(translationFits("Only {n} left", "Plus que quelques-uns")).toBe(false);
    expect(translationFits(`<p class="a">Hi</p>`, `<p class="a">Salut</p>`)).toBe(true);
    expect(translationFits(`<p class="a">Hi</p>`, `<p class="b">Salut</p>`)).toBe(false);
    expect(translationFits(`<a href="/x">Hi</a>`, `<a href="/y">Salut</a>`)).toBe(false);
    expect(translationFits("Hello", " ")).toBe(false);
  });
});
