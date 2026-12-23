import { z } from "zod";
import {
  AppDefSchema,
  APP_ICONS,
  FieldDefSchema,
  TileSchema,
  ViewSchema,
  ulid,
  BrandSettingsPatchSchema,
  CartSettingsPatchSchema,
  SiteFormDefSchema,
  addToCustomers,
  MAX_PRODUCT_FEATURES,
  MAX_PRODUCT_IMAGES,
  type BrandSettingsStore,
  type CartSettingsStore,
  type FormsRepo,
  type UploadedImage,
  type AppsRepo,
  type Block,
  type CommerceProvider,
  type ContentProvider,
} from "@opensell/data";
import type { ImageGenerator } from "./providers/openrouter-image.ts";
import { defineTool, type AgentTool, type ImageAttachment, type ModelProvider } from "./types.ts";

export interface StoreToolDeps {
  commerce: CommerceProvider | null; // null until Stripe is configured
  content: ContentProvider;
  apps: AppsRepo;
  cart: CartSettingsStore | null; // null when the site has no Open Sell cart (connected sites)
  forms: FormsRepo | null; // null when the site can't host Open Sell forms (connected sites)
  themes: ThemeSwitcher | null; // null when the site isn't Open Sell-managed
  images: ImageStudio | null; // the Designer agent; null when no image model is configured
  builder: { provider: ModelProvider; system: string; images?: ImageAttachment[] } | null; // the Builder agent for big jobs (plus this turn's images)
  styles: SiteStyler | null; // custom CSS + markup inspection; null when the site isn't Open Sell-managed
  brand: BrandSettingsStore | null; // brand colours over the theme; null when the site isn't Open Sell-managed
}

/** The site's custom stylesheet and a way to see rendered markup, implemented by the harness. */
export interface SiteStyler {
  get(): Promise<string>;
  set(css: string): Promise<{ bytes: number }>;
  inspect(path: string, section?: string): Promise<unknown>;
}

/** The Designer: an image model plus somewhere to put its pictures. */
export interface ImageStudio {
  generator: ImageGenerator;
  upload(image: { data: Uint8Array; filename: string; mimeType: string; alt: string }): Promise<UploadedImage>;
  /** Makes an uploaded image the site's logo (header and footer). */
  setLogo?(image: UploadedImage, alt: string): Promise<void>;
  /** Cleans up a generated logo before upload (trim, transparent background). */
  prepareLogo?(data: Uint8Array): Promise<{ data: Uint8Array; mimeType: string }>;
}

/** Site look switching, implemented by the harness (themes ship with it; the choice lives in the site). */
export interface ThemeSwitcher {
  list(): { id: string; name: string; description: string }[];
  current(): Promise<string | null>;
  apply(id: string): Promise<{ id: string; name: string }>;
}

/** Tools backed by the data layer. Every capability the agent has comes from here. */
export function storeTools(deps: StoreToolDeps): AgentTool[] {
  const tools = [
    ...(deps.commerce ? commerceTools(deps.commerce) : []),
    ...siteTools(deps.content),
    ...(deps.cart ? cartTools(deps.cart) : []),
    ...(deps.forms ? formTools(deps.forms) : []),
    ...(deps.themes ? themeTools(deps.themes) : []),
    ...(deps.images ? [designerTool(deps.images, deps.commerce)] : []),
    ...(deps.styles ? styleTools(deps.styles) : []),
    ...(deps.brand ? brandTools(deps.brand) : []),
    ...appTools(deps.apps),
    ...(deps.commerce ? customerTools(deps.commerce, deps.apps) : []),
  ];
  // The Builder works with every tool except handing off to itself.
  return deps.builder ? [...tools, builderTool(deps.builder, tools)] : tools;
}

const PURPOSE_STYLE: Record<string, string> = {
  product:
    "Professional e-commerce product photograph. The product alone, centred, on a clean seamless neutral background with soft studio lighting and a subtle natural shadow. Sharp focus, true-to-life colours.",
  hero: "Wide editorial lifestyle photograph for the top of an online store's homepage. Natural light, uncluttered composition with calm space for overlaid text.",
  section: "Editorial lifestyle photograph for a section of an online store page. Natural light, uncluttered composition.",
  banner: "Wide promotional banner image for an online store. Bold, simple composition.",
  logo: "A clean, modern brand logo for an online store: a simple flat vector-style mark and/or wordmark, crisp edges, at most two colours, centred with generous margins on a plain white background. Legible at small sizes. No mockups, no 3D, no photographic textures.",
};

function designerTool(studio: ImageStudio, commerce: CommerceProvider | null): AgentTool {
  return defineTool({
    name: "generate_image",
    description: `Ask the Designer (image model ${studio.generator.model}) to create one image: a product photo, homepage hero, section image or banner. Each image costs several cents, so only generate when the merchant asks or clearly wants visuals, and ask before making more than 3 at once. Describe the subject precisely (product, colours, materials, setting). The image goes into the site's media library; the result's \`image\` value can be put straight into a page block's image field with update_page_block. Pass product_id to also make it that product's main photo in Stripe.`,
    input: z.object({
      description: z.string().min(10).describe("What to show, concretely: subject, colours, materials, setting, mood"),
      purpose: z.enum(["product", "hero", "section", "banner", "logo"]),
      aspect_ratio: z.enum(["1:1", "4:3", "3:4", "3:2", "16:9", "9:16"]).optional().describe("Defaults: product 1:1, hero 16:9, section 4:3, banner 16:9, logo 3:2"),
      alt: z.string().min(1).max(160).describe("Short alt text describing the image for screen readers"),
      product_id: z.string().optional().describe("Stripe product to use this image as the main photo for"),
      use_as_logo: z.boolean().optional().describe("Make this image the site's logo (use purpose: logo, and include the store name if it should appear)"),
    }),
    run: async (i, ctx) => {
      const aspectRatio = i.aspect_ratio ?? { product: "1:1", hero: "16:9", section: "4:3", banner: "16:9", logo: "3:2" }[i.purpose];
      const prompt =
        i.purpose === "logo"
          ? `${PURPOSE_STYLE.logo}\n\nBrief: ${i.description}\n\nOnly the lettering the brief asks for, spelled exactly. No watermarks.`
          : `${PURPOSE_STYLE[i.purpose]}\n\nSubject: ${i.description}\n\nNo text, lettering, logos or watermarks in the image.`;
      ctx?.emit?.({ type: "activity", agent: "designer", state: "start" });
      const generated = await studio.generator.generate({ prompt, aspectRatio }).finally(() =>
        ctx?.emit?.({ type: "activity", agent: "designer", state: "end" }),
      );
      ctx?.emit?.({ type: "usage", usage: generated.usage });
      if (i.purpose === "logo" && studio.prepareLogo) Object.assign(generated, await studio.prepareLogo(generated.data));
      const ext = generated.mimeType.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
      const slug = i.alt.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "image";
      const uploaded = await studio.upload({ data: generated.data, mimeType: generated.mimeType, filename: `${slug}-${Date.now()}.${ext}`, alt: i.alt });
      let attachedTo: string | null = null;
      if (i.product_id) {
        if (!commerce) throw new Error("Stripe isn't connected, so the image can't be attached to a product");
        const product = (await commerce.listProducts()).find((p) => p.id === i.product_id);
        if (!product) throw new Error(`No product ${i.product_id}`);
        await commerce.updateProduct(i.product_id, { images: [uploaded.url, ...product.images.filter((u) => u !== uploaded.url)].slice(0, 8) });
        attachedTo = product.name;
      }
      let usedAsLogo = false;
      if (i.use_as_logo) {
        if (!studio.setLogo) throw new Error("This site can't take a logo from Open Sell");
        await studio.setLogo(uploaded, i.alt);
        usedAsLogo = true;
      }
      return { url: uploaded.url, image: uploaded.image, attachedToProduct: attachedTo, usedAsLogo };
    },
    display: (r) => ({ image: (r as { url: string }).url }),
  });
}

function brandTools(brand: BrandSettingsStore): AgentTool[] {
  return [
    defineTool({
      name: "get_brand_settings",
      description: "Get the store's brand settings: colour and corner-rounding overrides on top of the active theme (null = the theme's own value).",
      input: z.object({}),
      run: async () => brand.get(),
    }),
    defineTool({
      name: "update_brand_settings",
      description:
        "Change the store's brand colours (buttons, button text, accent, background, surfaces, text) or corner rounding. They apply over every theme; null resets one to the theme's value. Prefer this over custom CSS for colour changes. Keep text readable against its background.",
      input: BrandSettingsPatchSchema,
      run: async (patch) => brand.update(patch),
    }),
  ];
}

function styleTools(styles: SiteStyler): AgentTool[] {
  return [
    defineTool({
      name: "inspect_page",
      description:
        "See what a website page actually renders, to find the right CSS selectors. Without `section` you get an outline: one entry per page block, in order, with its index, id, classes and contents. With `section` (an index from the outline, or an id) you get that section's markup: tags, classes and where images sit.",
      input: z.object({
        path: z.string().default("/").describe("Page path, e.g. / or /shop or /contact"),
        section: z.string().optional().describe("Section index (e.g. 0) or id (e.g. hero)"),
      }),
      run: (i) => styles.inspect(i.path, i.section),
    }),
    defineTool({
      name: "get_site_styles",
      description: "Read the site's custom stylesheet: CSS applied on top of whichever theme is active.",
      input: z.object({}),
      run: async () => ({ css: (await styles.get()) || "/* empty */" }),
    }),
    defineTool({
      name: "update_site_styles",
      description: `Replace the site's custom stylesheet; it loads after the theme, so its rules win, and it's live on the next page load. Always send the full stylesheet: read it with get_site_styles first and keep the existing rules. Use it for visual changes blocks have no setting for, like overlays and gradient fades on images, spacing, sizes, colours of one section, or hiding something.

How to target things reliably:
- Inspect first (inspect_page) and use the real class names.
- The template's components use scoped styles (e.g. .hero__media[data-astro-cid-…]), which beat a bare class. Win with an id: give the block an anchor_id (update_page_block) and write #that-id .hero__media { … }. Use !important only as a last resort.
- Prefer the theme's tokens: var(--color-bg), var(--color-surface), var(--color-text), var(--color-brand), var(--radius-media), var(--font-display), var(--section-space).
- An overlay or fade on an image: give its container position: relative, then add a ::after with position: absolute; inset: 0; pointer-events: none; and a background gradient, e.g. linear-gradient(to right, var(--color-bg) 0%, transparent 60%). Keep the image's rounded corners with overflow: hidden on the container.
- Comment each group of rules so the merchant knows what it does.`,
      input: z.object({ css: z.string().describe("The complete stylesheet") }),
      run: async (i) => styles.set(i.css),
    }),
  ];
}

function builderTool(builder: { provider: ModelProvider; system: string; images?: ImageAttachment[] }, tools: AgentTool[]): AgentTool {
  return defineTool({
    name: "ask_builder",
    description: `Hand a big, multi-step job to the Builder (a stronger, pricier model: ${builder.provider.model}). Use it for work like rewriting the whole website, building several apps at once or a full store setup; do small edits yourself. Give a complete brief: what the merchant wants, the facts you know, and any decisions already made. The Builder has all your tools except this one and reports back what it did.`,
    input: z.object({ task: z.string().min(20).describe("Complete brief for the Builder") }),
    run: async (i, ctx) => {
      ctx?.emit?.({ type: "activity", agent: "builder", state: "start" });
      try {
        const result = await builder.provider.runTurn({
          system: builder.system,
          transcript: [],
          message: i.task,
          images: builder.images, // anything the merchant showed in this message (a screenshot to match, a sketch)
          tools,
          onEvent: (e) =>
            ctx?.emit?.(
              e.type === "usage"
                ? { type: "usage", usage: { ...e.usage, agent: e.usage.agent ?? "builder" } }
                : e.type === "action"
                  ? { type: "action", action: { ...e.action, agent: e.action.agent ?? "builder" } }
                  : e,
            ),
        });
        return { report: result.text, steps: result.actions.length };
      } finally {
        ctx?.emit?.({ type: "activity", agent: "builder", state: "end" });
      }
    },
  });
}

const productOptions = z
  .array(z.object({ name: z.string().min(1).max(30), values: z.array(z.string().min(1).max(40)).min(1).max(30) }))
  .max(3)
  .describe("Variant options, e.g. [{ name: 'Size', values: ['9','10','11'] }, { name: 'Color', values: ['White','Black'] }]");
const productVariants = z
  .array(
    z.object({
      options: z.record(z.string(), z.string()).describe("One value per option, e.g. { Size: '10', Color: 'White' }"),
      unit_amount: z.number().int().nonnegative().describe("This variant's price in minor units"),
      image: z.url().optional().describe("A photo of this variant"),
      stock: z.number().int().min(0).optional().describe("Units on hand, when the product tracks inventory"),
    }),
  )
  .max(100)
  .describe("The combinations to sell. Omit (when creating) to sell every combination at unit_amount");
const productExtras = {
  images: z.array(z.url()).max(MAX_PRODUCT_IMAGES).optional().describe("Up to 8 public image URLs; the first is the main photo. Replaces the current images"),
  features: z.array(z.string().min(1).max(80)).max(MAX_PRODUCT_FEATURES).optional().describe("Short selling points shown on the product page (up to 15)"),
  shippable: z.boolean().optional().describe("Physical goods that ship"),
  track_inventory: z.boolean().optional().describe("Keep stock counts (in Stripe); sold-out items can't be bought and orders reduce stock"),
  stock: z.number().int().min(0).optional().describe("Units on hand for a product without variants (variants set their own stock)"),
};

function commerceTools(commerce: CommerceProvider): AgentTool[] {
  return [
    defineTool({
      name: "list_products",
      description: "List the store's active products with prices (in minor units, e.g. cents), images, features, variants (each with its own price) and checkout links.",
      input: z.object({}),
      run: () => commerce.listProducts(),
    }),
    defineTool({
      name: "create_product",
      description:
        "Create a product: one-time, or a subscription when `interval` is set (charged every month, year…). Anything sold as a subscription or membership must have an interval. For sizes, colours and similar choices give `options` (and optionally `variants` with per-variant prices); each variant becomes its own Stripe price. Confirm the name, price and billing with the merchant if unclear.",
      input: z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        unit_amount: z.number().int().positive().describe("Price in minor units, e.g. 2500 for $25.00 (the default for variants)"),
        currency: z.string().length(3).default("usd").describe("ISO 4217 code, lowercase"),
        interval: z.enum(["day", "week", "month", "year"]).optional().describe("Billing interval for a subscription; omit for a one-time price"),
        ...productExtras,
        options: productOptions.optional(),
        variants: productVariants.optional(),
      }),
      run: (i) =>
        commerce.createProduct({
          name: i.name,
          description: i.description,
          unitAmount: i.unit_amount,
          currency: i.currency.toLowerCase(),
          interval: i.interval,
          images: i.images,
          features: i.features,
          shippable: i.shippable,
          trackInventory: i.track_inventory,
          stock: i.stock,
          options: i.options,
          variants: i.variants?.map((v) => ({ options: v.options, unitAmount: v.unit_amount, image: v.image, stock: v.stock })),
        }),
    }),
    defineTool({
      name: "update_product",
      description:
        "Change a product's name, description, price or billing, images, features or variants, or archive it (hide it from sale; history is kept). `interval` turns it into a subscription (or \"one_time\" back into a single payment). A new price or billing becomes the product's price (for every variant, when it has them); existing checkout links keep their old price, so make a new link after changing it. To change variants send `options` and the full list of `variants` to sell (unchanged ones keep their prices; ones left out stop selling); `options: []` removes variants. Confirm before archiving.",
      input: z.object({
        product_id: z.string(),
        name: z.string().min(1).optional(),
        description: z.string().optional(),
        unit_amount: z.number().int().positive().optional().describe("New price in minor units, e.g. 1800 for $18.00"),
        interval: z.enum(["one_time", "day", "week", "month", "year"]).optional().describe("New billing: a subscription interval, or one_time"),
        archived: z.boolean().optional().describe("true archives the product"),
        ...productExtras,
        options: productOptions.optional(),
        variants: productVariants.optional(),
      }),
      run: (i) =>
        commerce.updateProduct(i.product_id, {
          name: i.name,
          description: i.description,
          unitAmount: i.unit_amount,
          interval: i.interval === undefined ? undefined : i.interval === "one_time" ? null : i.interval,
          active: i.archived === undefined ? undefined : !i.archived,
          images: i.images,
          features: i.features,
          shippable: i.shippable,
          trackInventory: i.track_inventory,
          stock: i.stock,
          options: i.options,
          variants: i.variants?.map((v) => ({ options: v.options, unitAmount: v.unit_amount, image: v.image, stock: v.stock })),
        }),
    }),
    defineTool({
      name: "set_stock",
      description:
        "Set units on hand for a product (or one of its variants, by its price id from list_products) that tracks inventory. Use it for restocks and stock counts. Orders reduce stock automatically.",
      input: z.object({ price_id: z.string().describe("The product's price id, or a variant's priceId"), stock: z.number().int().min(0) }),
      run: async (i) => {
        await commerce.setStock(i.price_id, i.stock);
        return { stock: i.stock };
      },
    }),
    defineTool({
      name: "create_checkout_link",
      description: "Get a shareable hosted checkout link for a product. Reuses an existing link if there is one.",
      input: z.object({ product_id: z.string() }),
      run: async (i) => ({ url: await commerce.createCheckoutLink(i.product_id) }),
    }),
    defineTool({
      name: "list_recent_orders",
      description: "List recent completed orders, newest first.",
      input: z.object({ limit: z.number().int().min(1).max(100).default(20) }),
      run: (i) => commerce.listOrders({ limit: i.limit }),
    }),
  ];
}

function siteTools(content: ContentProvider): AgentTool[] {
  const blockFields = z
    .record(z.string(), z.unknown())
    .describe("Block field slug → value, as listed by list_block_types. null clears a field (e.g. an image).");
  const newBlock = async (type: string, fields: Record<string, unknown>): Promise<Block> => {
    const info = (await content.listBlockTypes()).find((t) => t.type === type);
    if (!info) throw new Error(`Unknown block type "${type}". Use list_block_types to see the options.`);
    return { ...stripNulls(fields), _type: type, _version: info.version, _key: `sr-${ulid().slice(-10).toLowerCase()}` };
  };

  return [
    defineTool({
      name: "get_site_info",
      description:
        "Get the website's URL, whether it's running, its title and tagline, and an outline of every page (slug, title, and each block's key, type and headline).",
      input: z.object({}),
      run: async () => {
        const reachable = await content.isReachable();
        if (!reachable) return { siteUrl: content.siteUrl, reachable };
        const [settings, pages] = await Promise.all([content.getSettings(), content.listPages()]);
        return { siteUrl: content.siteUrl, reachable, ...settings, pages };
      },
    }),
    defineTool({
      name: "get_page",
      description: "Get a page's full content: every block with all of its fields. Read a page before changing it.",
      input: z.object({ page: z.string().describe("Page slug, e.g. home") }),
      run: (i) => content.getPage(i.page),
    }),
    defineTool({
      name: "list_block_types",
      description: "List the block types pages can contain (hero, features, call to action…) with their fields, required fields, allowed options and limits.",
      input: z.object({}),
      run: () => content.listBlockTypes(),
    }),
    defineTool({
      name: "update_site_settings",
      description: "Change the site's title (the wordmark in the header and footer) and/or tagline.",
      input: z.object({ title: z.string().min(1).optional(), tagline: z.string().optional() }),
      run: (i) => content.updateSettings(i),
    }),
    defineTool({
      name: "update_page_block",
      description:
        "Change some fields of one block on a page (e.g. the home hero's headline and buttons). Fields you leave out are unchanged. The change is published immediately.",
      input: z.object({ page: z.string(), block_key: z.string().describe("The block's key from get_site_info or get_page"), fields: blockFields }),
      run: async (i) => {
        const page = await content.getPage(i.page);
        const block = page.blocks.find((b) => b._key === i.block_key);
        if (!block) throw new Error(`No block "${i.block_key}" on ${i.page}. Use get_page to see its blocks.`);
        const { _type, _version, _key, ...rest } = block;
        const updated: Block = { ...stripNulls({ ...rest, ...i.fields }), _type, _version, _key };
        return content.savePage(i.page, { blocks: page.blocks.map((b) => (b === block ? updated : b)) });
      },
    }),
    defineTool({
      name: "add_page_block",
      description: "Add a new block to a page, after a given block or at the end. Check list_block_types for the fields it needs. Published immediately.",
      input: z.object({
        page: z.string(),
        block_type: z.string().describe("e.g. marketing_features"),
        fields: blockFields,
        after_block_key: z.string().optional().describe("Insert after this block; omit to add at the end"),
      }),
      run: async (i) => {
        const page = await content.getPage(i.page);
        const block = await newBlock(i.block_type, i.fields);
        const at = i.after_block_key ? page.blocks.findIndex((b) => b._key === i.after_block_key) + 1 : page.blocks.length;
        if (at === 0) throw new Error(`No block "${i.after_block_key}" on ${i.page}`);
        return content.savePage(i.page, { blocks: [...page.blocks.slice(0, at), block, ...page.blocks.slice(at)] });
      },
    }),
    defineTool({
      name: "remove_page_block",
      description: "Remove a block from a page. Confirm with the merchant first unless they asked for it. Published immediately.",
      input: z.object({ page: z.string(), block_key: z.string() }),
      run: async (i) => {
        const page = await content.getPage(i.page);
        if (!page.blocks.some((b) => b._key === i.block_key)) throw new Error(`No block "${i.block_key}" on ${i.page}`);
        return content.savePage(i.page, { blocks: page.blocks.filter((b) => b._key !== i.block_key) });
      },
    }),
    defineTool({
      name: "create_page",
      description: "Create and publish a new page at /{slug}, optionally with blocks. Start most pages with a hero block.",
      input: z.object({
        slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "lowercase words separated by hyphens"),
        title: z.string().min(1),
        blocks: z.array(z.object({ block_type: z.string(), fields: blockFields })).default([]),
      }),
      run: async (i) => {
        const blocks = await Promise.all(i.blocks.map((b) => newBlock(b.block_type, b.fields)));
        return content.createPage({ slug: i.slug, title: i.title, blocks });
      },
    }),
  ];
}

/** null means "clear this field": drop it from the stored block. */
function stripNulls(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null));
}

function cartTools(cart: CartSettingsStore): AgentTool[] {
  return [
    defineTool({
      name: "get_cart_settings",
      description: "Get the website cart drawer's current settings: wording, side, width, colours, corner radius, thumbnails, quantity controls, open-on-add and free-shipping bar.",
      input: z.object({}),
      run: async () => cart.get(),
    }),
    defineTool({
      name: "update_cart_settings",
      description:
        "Change the website's cart drawer. Only send what changes; colours merge and null resets a setting to the site's theme. Changes show on the site immediately (the drawer opens from the cart icon in the header).",
      input: CartSettingsPatchSchema,
      run: async (patch) => cart.update(patch),
    }),
  ];
}

function themeTools(themes: ThemeSwitcher): AgentTool[] {
  return [
    defineTool({
      name: "list_themes",
      description: "List the website themes (overall look: colours, fonts, shapes) and which one is active.",
      input: z.object({}),
      run: async () => ({ current: await themes.current(), themes: themes.list() }),
    }),
    defineTool({
      name: "apply_theme",
      description: "Switch the website to another theme. Only the look changes; pages, products, forms and the cart stay. The site reloads in a few seconds.",
      input: z.object({ id: z.string() }),
      run: async (i) => themes.apply(i.id),
    }),
  ];
}

function formTools(forms: FormsRepo): AgentTool[] {
  return [
    defineTool({
      name: "list_site_forms",
      description: "List the website forms that save into custom apps.",
      input: z.object({}),
      run: () => forms.list(),
    }),
    defineTool({
      name: "save_site_form",
      description:
        "Create or update a website form that saves each submission as a record in a custom app (e.g. drop sign-ups into Registrations). Visitors can only fill the listed fields; `fixed` values are set on every submission and can't be changed by visitors (use them for status and which drop it's for). The form must ask for or fix every required field. Then show it on a page with add_page_block, block_type \"opensell_form\", fields { headline, form: <form id>, body }.",
      input: SiteFormDefSchema,
      run: (def) => forms.save(def),
    }),
    defineTool({
      name: "delete_site_form",
      description: "Delete a website form. Remove its opensell_form block from pages too. Confirm first.",
      input: z.object({ id: z.string() }),
      run: async (i) => {
        await forms.delete(i.id);
        return { deleted: true };
      },
    }),
  ];
}

function customerTools(commerce: CommerceProvider, apps: AppsRepo): AgentTool[] {
  return [
    defineTool({
      name: "list_customers",
      description: "List the store's customers (kept in Stripe), newest first, or search by name or email. Includes where each came from and whether they agreed to marketing email.",
      input: z.object({ query: z.string().optional(), limit: z.number().int().min(1).max(100).default(25) }),
      run: (i) => commerce.listCustomers({ query: i.query, limit: i.limit }),
    }),
    defineTool({
      name: "get_customer",
      description: "One customer's details with their orders and subscriptions. Pass their id or email.",
      input: z.object({ customer: z.string() }),
      run: async (i) => {
        const c = i.customer.includes("@") ? await commerce.findCustomerByEmail(i.customer) : await commerce.getCustomer(i.customer);
        if (!c) throw new Error(`No customer "${i.customer}"`);
        const [orders, subscriptions] = await Promise.all([commerce.listCustomerOrders(c.id), commerce.listCustomerSubscriptions(c.id)]);
        return { ...c, orders, subscriptions };
      },
    }),
    defineTool({
      name: "add_records_to_customers",
      description:
        "Add people from an app (registrations, bookings, sign-ups…) to the store's customers in Stripe, matched by email so nobody is duplicated. The app needs an email field. Give ids, or all: true for every unarchived record. Website forms already do this automatically for each sign-up. Never marks anyone as agreeing to marketing.",
      input: z.object({ app: z.string(), ids: z.array(z.string()).optional(), all: z.boolean().optional() }),
      run: async (i) => {
        if (!i.ids && !i.all) throw new Error("Say which records: ids, or all: true");
        const records = (await apps.listRecords(i.app, { archived: "all", limit: 5000 })).filter((r) => (i.ids ? i.ids.includes(r.id) : !r.archivedAt));
        return addToCustomers({ commerce, apps }, i.app, records);
      },
    }),
  ];
}

function appTools(apps: AppsRepo): AgentTool[] {
  const recordValues = z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .describe(
      "Field slug → value. money fields are minor units (2500 = $25.00); datetime is ISO 8601 with the store's UTC offset (2026-12-22T10:00:00-08:00); date fields are YYYY-MM-DD",
    );
  return [
    defineTool({
      name: "list_apps",
      description: "List the merchant's custom apps (e.g. Bookings, Clients) with their fields and views.",
      input: z.object({}),
      run: () => apps.list(),
    }),
    defineTool({
      name: "create_app",
      description:
        "Create a custom app: a menu section with its own data table and screen. Use it when the merchant needs to track something Stripe and the website don't cover (bookings, clients, inventory, suppliers…). Pick the view that fits: calendar for appointments, kanban for things that move through stages, table otherwise. Add up to 4 summary tiles.",
      input: AppDefSchema,
      run: (def) => apps.create(def),
    }),
    defineTool({
      name: "update_app",
      description:
        "Change an existing app. `fields` adds new fields or edits existing ones (label, options, required) by slug; fields can't be removed or change type. Other properties replace the current value.",
      input: z.object({
        slug: z.string(),
        label: z.string().min(1).max(40).optional(),
        labelSingular: z.string().min(1).max(40).optional(),
        icon: z.enum(APP_ICONS).optional(),
        fields: z.array(FieldDefSchema).optional(),
        view: ViewSchema.optional(),
        tiles: z.array(TileSchema).max(4).optional(),
      }),
      run: ({ slug, ...patch }) => apps.update(slug, patch),
    }),
    defineTool({
      name: "list_records",
      description: "List records in an app, newest first. Archived records are left out unless `archived` is true.",
      input: z.object({ app: z.string(), limit: z.number().int().min(1).max(500).default(100), archived: z.boolean().default(false) }),
      run: (i) => apps.listRecords(i.app, { limit: i.limit, archived: i.archived }),
    }),
    defineTool({
      name: "archive_records",
      description:
        "Archive records in bulk: they disappear from the app's screen and counts but are kept and can be restored. Prefer this to deleting (e.g. clearing out last week's registrations). Give ids, or a filter: older_than_days and/or where (exact field values); all: true archives every record. Set restore: true to bring archived records back. Tell the merchant how many changed.",
      input: z.object({
        app: z.string(),
        ids: z.array(z.string()).optional(),
        older_than_days: z.number().min(0).optional().describe("Records created more than this many days ago"),
        where: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe("Field slug → exact value, e.g. { reg_status: 'Not selected' }"),
        all: z.boolean().optional().describe("Required to archive every record when no ids or filter are given"),
        restore: z.boolean().default(false),
      }),
      run: async (i) => {
        const filter = { ids: i.ids, olderThanDays: i.older_than_days, where: i.where };
        if (!i.ids && i.older_than_days === undefined && !i.where && !i.all) throw new Error("Say which records: ids, older_than_days, where, or all: true");
        const changed = await apps.archiveRecords(i.app, filter, !i.restore);
        return { [i.restore ? "restored" : "archived"]: changed };
      },
    }),
    defineTool({
      name: "add_record",
      description: "Add a record to an app.",
      input: z.object({ app: z.string(), values: recordValues }),
      run: (i) => apps.createRecord(i.app, i.values),
    }),
    defineTool({
      name: "update_record",
      description: "Change some fields of a record. Fields you leave out are unchanged; null clears a field.",
      input: z.object({ app: z.string(), id: z.string(), values: recordValues }),
      run: (i) => apps.updateRecord(i.app, i.id, i.values),
    }),
    defineTool({
      name: "delete_record",
      description: "Delete a record. Confirm with the merchant first unless they explicitly asked for it.",
      input: z.object({ app: z.string(), id: z.string() }),
      run: async (i) => {
        await apps.deleteRecord(i.app, i.id);
        return { deleted: true };
      },
    }),
  ];
}
