import { z } from "zod";
import {
  BrandSchema,
  CartSettingsSchema,
  ImageSchema,
  LinkSchema,
  PageSchema,
  SectionSchema,
  SiteSchema,
  THEMES,
  RESERVED_SLUGS,
  LANGUAGE_CODES,
  customHtmlProblems,
  getTheme,
  type Page,
  type Section,
  type SiteStore,
} from "@opensell/site";
import { defineTool, type AgentTool } from "./types.ts";

/**
 * Tools for the store's website: settings (name, logo, announcement, navigation, theme, brand,
 * cart) and pages made of typed sections. Everything is validated against @opensell/site's
 * schemas before it's saved, so the site always builds.
 */
export interface WebsiteDeps {
  store: SiteStore;
  /** Where the merchant can see a page (the preview, or the live site once published). */
  pageUrl(slug: string): string;
}

/** What each section is for, so the model picks the right one (schemas come from list_section_types). */
const SECTION_GUIDE: Record<Section["type"], string> = {
  promo: "The big opener or a mid-page promotion: a timely message ('New drop', '20% off this weekend') with buttons and an optional image. Layouts: split (text beside image), overlay (text on a full-width image), centered (no image).",
  products: "A grid of products from Stripe: pick productIds in order, or leave empty for the newest. Use for 'New arrivals', 'Best sellers'.",
  categories: "2–6 large image tiles linking to collections or pages ('Shop men', 'Shop women').",
  features: "Selling points or 'why us' with icons: grid (centred cards) or list (icon rows).",
  incentives: "A slim row of reassurance: free shipping, returns, secure checkout. Up to 4.",
  image_text: "A story block: image on one side, heading, Markdown text and a button on the other.",
  testimonials: "Customer quotes with optional star ratings.",
  faq: "Questions and answers that expand.",
  text: "Plain Markdown text: policies, about, long copy.",
  gallery: "A grid of images (lookbook, behind the scenes).",
  form: "A website form defined with save_site_form (sign-ups, enquiries); submissions land in custom data.",
  custom:
    "For a distinctive design no typed section can do (an editorial hero, a lookbook layout): HTML styled only with Tailwind utility classes, which are compiled into the site's stylesheet. No <style> blocks and no invented class names (both style nothing, and the save is refused); use Tailwind's arbitrary values for anything special: text-[clamp(4rem,12vw,10rem)], leading-[0.9], tracking-[-0.04em], [writing-mode:vertical-rl], grid-cols-[1fr_1.2fr], min-h-[80vh], bg-[#c0302b]. Prefer theme tokens (bg-bg, text-fg, text-muted-fg, bg-muted, border-border, bg-primary, text-primary-fg, text-accent, bg-dark, text-dark-fg, rounded-card, rounded-button, font-display) so theme changes restyle it, and the container 'mx-auto max-w-7xl px-4 sm:px-6 lg:px-8'. Images: site paths like /media/x.webp. No scripts or forms.",
  records: "Records from a custom data app, built into the page: approved reviews, team members, events, a wall of entries. The app must publish them (update_app publish: which records via `where`, which fields). Choose layout (reviews = stars with an average, cards, list) and which fields to `show`. In site productSections with productField set, each product page shows only its own records (and gets star ratings in search results).",
  app: "Content from an installed app's island that can go on pages (slot page.section), e.g. a reviews wall. Set app (its id) and island (the island id) from list_installed_apps. For islands on every product page, use update_website productIslands instead.",
};

const newId = (type: string, taken: Set<string>) => {
  let i = 1;
  while (taken.has(`${type.replace(/_/g, "-")}-${i}`)) i++;
  return `${type.replace(/_/g, "-")}-${i}`;
};

function summary(p: Page, url: string) {
  return {
    slug: p.slug,
    url,
    title: p.title,
    sections: p.sections.map((s) => ({ id: s.id, type: s.type, heading: "heading" in s ? s.heading : undefined })),
  };
}

export function websiteTools(deps: WebsiteDeps): AgentTool[] {
  const { store } = deps;
  const page = async (slug: string) => {
    const p = await store.getPage(slug);
    if (!p) throw new Error(`There's no page "${slug}". Pages: ${(await store.listPages()).map((x) => x.slug).join(", ")}`);
    return p;
  };
  /** Refuses custom HTML that would end up unstyled or stripped, so the model fixes it instead of the merchant finding out. */
  const checkCustom = async (sections: Section[], theme?: string) => {
    const custom = sections.filter((s) => s.type === "custom");
    if (!custom.length) return;
    const site = await store.getSite();
    for (const s of custom) {
      const problems = await customHtmlProblems(s.html, getTheme(theme ?? site.theme), site.brand);
      if (problems.length) throw new Error(`Nothing was saved: custom section "${s.id}" wouldn't look right on the site.\n- ${problems.join("\n- ")}`);
    }
  };
  const save = async (p: Page, changed: Section[] = []) => {
    await checkCustom(changed);
    const saved = await store.savePage(p);
    return { ...summary(saved, deps.pageUrl(saved.slug)) };
  };

  const tools: AgentTool[] = [
    defineTool({
      name: "get_website",
      description:
        "The store's website: its settings (name, tagline, logo, announcement bar, navigation, theme, brand colours, cart text) and every page with its sections. The shop (/shop), each product's page (/products/<name>), the cart and checkout are built automatically from Stripe and need no pages.",
      input: z.object({}),
      run: async () => {
        const site = await store.getSite();
        const pages = await store.listPages();
        return {
          settings: site,
          pages: pages.map((p) => summary(p, deps.pageUrl(p.slug))),
          themes: THEMES.map((t) => ({ id: t.id, name: t.name, description: t.description, active: t.id === site.theme })),
          generatedPages: ["/shop", "/products/<product>", "/thank-you"],
        };
      },
    }),
    defineTool({
      name: "update_website",
      description:
        "Change site-wide settings. Send only what changes. navigation.header and navigation.footer replace the whole list, so include existing links you keep. theme is a theme id from get_website (switching restyles every page). brand overrides theme colours (any CSS colour; null goes back to the theme's) and corner rounding. logo is an image ({ src, alt }) or null.",
      input: z.object({
        title: z.string().min(1).max(80).optional(),
        tagline: z.string().max(200).optional(),
        logo: ImageSchema.nullable().optional(),
        announcement: z.string().max(140).nullable().optional().describe("A short line above the header, e.g. 'Free shipping over $75'; null removes it"),
        theme: z.string().optional(),
        brand: BrandSchema.partial().optional(),
        navigation: z.object({ header: z.array(LinkSchema).max(8).optional(), footer: z.array(z.object({ heading: z.string().min(1).max(40), links: z.array(LinkSchema).max(8) })).max(4).optional() }).optional(),
        cart: CartSettingsSchema.partial().optional(),
        thankYou: z
          .object({ heading: z.string().min(1).max(120).optional(), message: z.string().max(600).optional() })
          .optional()
          .describe("The page shoppers see after paying; their order summary is shown below it automatically"),
        aiCrawlers: z.enum(["allow", "block"]).optional().describe("Whether AI assistants and their crawlers may read the site (search engines always can)"),
        social: z.array(z.string().regex(/^https:\/\/\S+$/)).max(8).optional().describe("The store's social profile URLs; replaces the list"),
        email: z.email().nullable().optional().describe("Contact email for customers and AI agents"),
        productSections: z
          .array(SectionSchema)
          .max(6)
          .optional()
          .describe(
            "Sections on every product page, below the details; replaces the list. A records section with productField shows that product's records (e.g. its reviews); a form whose app has a product field fills it in with the product and hides it. Section ids must be unique",
          ),
        productIslands: z
          .array(z.object({ app: z.string(), island: z.string() }))
          .max(6)
          .optional()
          .describe("Installed apps' islands on every product page (from list_installed_apps); replaces the list"),
        reviews: z
          .object({ enabled: z.boolean().optional(), moderate: z.boolean().optional(), heading: z.string().min(1).max(60).optional() })
          .optional()
          .describe("Built-in product reviews: stars, approved reviews and a review form on every product page. moderate (default true) holds new reviews for approval"),
        languages: z
          .object({
            main: z.enum(LANGUAGE_CODES as [string, ...string[]]).optional().describe("The language the site is written in"),
            others: z.array(z.enum(LANGUAGE_CODES as [string, ...string[]])).max(10).optional().describe("Other languages shoppers can switch to; replaces the list"),
            auto: z.boolean().optional().describe("Translate new and changed text automatically before publishing (default true)"),
          })
          .optional()
          .describe(`Offer the site in more languages: each is a full translated copy at /<code>/ with a language menu; checkout and the shopping assistant follow it. Codes: ${LANGUAGE_CODES.join(", ")}. Translation runs by itself; write content in the main language only`),
        wishlist: z
          .object({ enabled: z.boolean().optional(), label: z.string().min(1).max(30).optional() })
          .optional()
          .describe("Built-in wishlist kept in each shopper's browser: a heart on product pages and a slide-out panel from the header, like the cart"),
      }),
      run: async (patch) => {
        const site = await store.getSite();
        if (patch.theme && !THEMES.some((t) => t.id === patch.theme)) throw new Error(`Unknown theme "${patch.theme}". Themes: ${THEMES.map((t) => t.id).join(", ")}`);
        if (patch.productSections) await checkCustom(patch.productSections, patch.theme);
        const next = SiteSchema.parse({
          ...site,
          ...Object.fromEntries(Object.entries(patch).filter(([k, v]) => v !== undefined && !["brand", "navigation", "cart", "thankYou", "wishlist", "reviews", "languages"].includes(k))),
          brand: { ...site.brand, ...patch.brand },
          navigation: { ...site.navigation, ...patch.navigation },
          cart: { ...site.cart, ...patch.cart },
          thankYou: { ...site.thankYou, ...patch.thankYou },
          wishlist: { ...site.wishlist, ...patch.wishlist },
          reviews: { ...site.reviews, ...patch.reviews },
          languages: { ...site.languages, ...patch.languages },
        });
        return store.saveSite(next);
      },
    }),
    defineTool({
      name: "list_section_types",
      description: "The kinds of section a page can have, what each is for, and the exact fields each takes (JSON Schema). Read it before adding or changing sections.",
      input: z.object({ type: z.enum(Object.keys(SECTION_GUIDE) as [Section["type"], ...Section["type"][]]).optional().describe("Just this one type") }),
      run: async ({ type }) =>
        SectionSchema.options
          .filter((o) => !type || o.shape.type.value === type)
          .map((o) => ({ type: o.shape.type.value, use: SECTION_GUIDE[o.shape.type.value as Section["type"]], schema: z.toJSONSchema(o, { io: "input", unrepresentable: "any" }) })),
    }),
    defineTool({
      name: "get_page",
      description: "One page with all of its sections and their fields.",
      input: z.object({ slug: z.string().describe("Page slug; 'home' is the front page") }),
      run: async ({ slug }) => ({ ...(await page(slug)), url: deps.pageUrl(slug) }),
    }),
    defineTool({
      name: "create_page",
      description: `Add a page, served at /<slug>. Give it sections straight away (see list_section_types). Add it to navigation with update_website if shoppers should find it. Reserved: ${RESERVED_SLUGS.join(", ")}.`,
      input: z.object({
        slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/),
        title: z.string().min(1).max(120),
        description: z.string().max(300).optional().describe("For search engines"),
        sections: z.array(z.record(z.string(), z.unknown())).max(40).default([]).describe("Sections in order; ids are added if missing"),
      }),
      run: async (i) => {
        if (await store.getPage(i.slug)) throw new Error(`/${i.slug} already exists; change it with the section tools`);
        const taken = new Set<string>();
        const sections = i.sections.map((s) => {
          const id = typeof s.id === "string" && s.id ? s.id : newId(String(s.type), taken);
          taken.add(id);
          return SectionSchema.parse({ ...s, id });
        });
        return save(PageSchema.parse({ slug: i.slug, title: i.title, description: i.description ?? "", sections }), sections);
      },
    }),
    defineTool({
      name: "update_page",
      description: "Rename a page or change its search description. To change its content, use the section tools.",
      input: z.object({ slug: z.string(), title: z.string().min(1).max(120).optional(), description: z.string().max(300).optional() }),
      run: async ({ slug, ...patch }) => save({ ...(await page(slug)), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) }),
    }),
    defineTool({
      name: "delete_page",
      description: "Delete a page (not the home page). Remove links to it from navigation too.",
      input: z.object({ slug: z.string() }),
      run: async ({ slug }) => {
        await page(slug);
        await store.deletePage(slug);
        return { deleted: slug };
      },
    }),
    defineTool({
      name: "add_section",
      description: "Add a section to a page, at the end or after another section. Check its fields with list_section_types first.",
      input: z.object({
        page: z.string(),
        section: z.record(z.string(), z.unknown()).describe("The section: { type, …fields }. id is optional"),
        after: z.string().optional().describe("Put it after the section with this id; 'start' puts it first; omit for the end"),
      }),
      run: async (i) => {
        const p = await page(i.page);
        const taken = new Set(p.sections.map((s) => s.id));
        const id = typeof i.section.id === "string" && i.section.id && !taken.has(i.section.id) ? i.section.id : newId(String(i.section.type), taken);
        const section = SectionSchema.parse({ ...i.section, id });
        const at = i.after === "start" ? 0 : i.after ? p.sections.findIndex((s) => s.id === i.after) + 1 : p.sections.length;
        if (i.after && i.after !== "start" && at === 0) throw new Error(`No section "${i.after}" on ${i.page}`);
        p.sections.splice(at, 0, section);
        return save(p, [section]);
      },
    }),
    defineTool({
      name: "update_section",
      description: "Change some fields of a section; fields you leave out stay as they are, and null removes an optional field. Lists (items, images, productIds) are replaced whole.",
      input: z.object({ page: z.string(), id: z.string(), changes: z.record(z.string(), z.unknown()) }),
      run: async (i) => {
        const p = await page(i.page);
        const index = p.sections.findIndex((s) => s.id === i.id);
        if (index < 0) throw new Error(`No section "${i.id}" on ${i.page}. Sections: ${p.sections.map((s) => s.id).join(", ")}`);
        const merged: Record<string, unknown> = { ...p.sections[index], ...i.changes, id: i.id, type: p.sections[index]!.type };
        for (const [k, v] of Object.entries(merged)) if (v === null) delete merged[k];
        p.sections[index] = SectionSchema.parse(merged);
        return save(p, [p.sections[index]!]);
      },
    }),
    defineTool({
      name: "move_section",
      description: "Move a section to a new position (0 is the top of the page).",
      input: z.object({ page: z.string(), id: z.string(), position: z.number().int().min(0) }),
      run: async (i) => {
        const p = await page(i.page);
        const index = p.sections.findIndex((s) => s.id === i.id);
        if (index < 0) throw new Error(`No section "${i.id}" on ${i.page}`);
        const [s] = p.sections.splice(index, 1);
        p.sections.splice(Math.min(i.position, p.sections.length), 0, s!);
        return save(p);
      },
    }),
    defineTool({
      name: "remove_section",
      description: "Remove a section from a page.",
      input: z.object({ page: z.string(), id: z.string() }),
      run: async (i) => {
        const p = await page(i.page);
        if (!p.sections.some((s) => s.id === i.id)) throw new Error(`No section "${i.id}" on ${i.page}`);
        p.sections = p.sections.filter((s) => s.id !== i.id);
        return save(p);
      },
    }),
  ];
  // A model may call several of these at once; each reads and saves pages, so they take turns.
  return tools.map((t) => ({ ...t, run: (input, ctx) => store.exclusive(() => t.run(input, ctx)) }) as AgentTool);
}
