import { PageSchema, SiteSchema, type Page, type Site } from "./schema.ts";

/** A new store's site: a home page that sells, plus About, Shipping & returns and Contact. */
export function starterSite(title: string, tagline = ""): Site {
  return SiteSchema.parse({
    title,
    tagline,
    navigation: {
      header: [
        { label: "Shop", href: "/shop" },
        { label: "About", href: "/about" },
        { label: "Contact", href: "/contact" },
      ],
      footer: [
        { heading: "Shop", links: [{ label: "All products", href: "/shop" }] },
        {
          heading: "Help",
          links: [
            { label: "Shipping & returns", href: "/shipping" },
            { label: "Contact", href: "/contact" },
          ],
        },
      ],
    },
  });
}

export function starterPages(): Page[] {
  return [
    {
      slug: "home",
      title: "Home",
      description: "",
      sections: [
        { id: "promo", type: "promo", eyebrow: "New in", heading: "Made to be worn every day", text: "Tell shoppers what makes your products worth it, in a sentence or two.", button: { label: "Shop now", href: "/shop" }, layout: "centered", tone: "light" },
        {
          id: "incentives",
          type: "incentives",
          tone: "muted",
          items: [
            { title: "Free shipping", text: "On orders over $75", icon: "truck" },
            { title: "Easy returns", text: "30 days, no questions asked", icon: "refresh-cw" },
            { title: "Secure checkout", text: "Powered by Stripe", icon: "lock" },
          ],
        },
        { id: "products", type: "products", heading: "Shop the collection", productIds: [], limit: 8, columns: 4, link: { label: "Shop all", href: "/shop" } },
        {
          id: "faq",
          type: "faq",
          heading: "Questions",
          items: [
            { question: "How long does shipping take?", answer: "Most orders arrive in 3–5 business days." },
            { question: "Can I return my order?", answer: "Yes. Send it back within 30 days for a full refund." },
          ],
        },
      ],
    },
    {
      slug: "about",
      title: "About",
      description: "Who we are and what we make.",
      sections: [{ id: "story", type: "text", heading: "Our story", body: "Tell your story here: who you are, why you started, and what you care about.", align: "left" }],
    },
    {
      slug: "shipping",
      title: "Shipping & returns",
      description: "Delivery times and how returns work.",
      sections: [
        {
          id: "policy",
          type: "text",
          heading: "Shipping & returns",
          body: "## Shipping\n\nOrders ship within 1–2 business days. Delivery usually takes 3–5 business days.\n\n## Returns\n\nUnworn items can be returned within 30 days for a full refund.",
          align: "left",
        },
      ],
    },
    {
      slug: "contact",
      title: "Contact",
      description: "Get in touch.",
      sections: [{ id: "contact", type: "text", heading: "Get in touch", body: "Questions about an order? Email us at [hello@example.com](mailto:hello@example.com).", align: "left" }],
    },
  ].map((p) => PageSchema.parse(p));
}
