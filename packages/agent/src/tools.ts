import { z } from "zod";
import {
  AppDefSchema,
  APP_ICONS,
  FieldDefSchema,
  TileSchema,
  ViewSchema,
  PublishSchema,
  ulid,
  SiteFormDefSchema,
  addToCustomers,
  MAX_PRODUCT_FEATURES,
  MAX_PRODUCT_IMAGES,
  DISCOUNT_CODE,
  type FormsRepo,
  type AppsRepo,
  type CommerceProvider,
} from "@opensell/data";
import type { ImageGenerator } from "./providers/openrouter-image.ts";
import { defineTool, type AgentTool, type ImageAttachment, type ModelProvider } from "./types.ts";
import { websiteTools, type WebsiteDeps } from "./website-tools.ts";

export interface StoreToolDeps {
  commerce: CommerceProvider | null; // the payment provider (Stripe or Square); null until it has a key
  apps: AppsRepo;
  website: WebsiteDeps | null; // the store's website (pages, settings, theme)
  forms: FormsRepo | null;
  images: ImageStudio | null; // the Designer agent; null when no image model is configured
  builder: { provider: ModelProvider; system: string; images?: ImageAttachment[] } | null; // the Builder agent for big jobs (plus this turn's images)
  analytics?: { report(days: 7 | 30 | 90): Promise<unknown> } | null; // the Home dashboard's figures, implemented by the harness
  extra?: AgentTool[]; // tools the harness adds, e.g. installed apps' tools (the Builder gets them too)
}

/** An image saved into the website's media: `image` goes into sections, `url` shows it now. */
export interface SavedImage {
  image: { src: string; alt: string };
  url: string; // where Open Sell can show it (the preview)
  publicUrl: string | null; // its address on the live site, once published (needed for product photos: the provider copies them from there)
}

/** The Designer: an image model plus somewhere to put its pictures. */
export interface ImageStudio {
  generator: ImageGenerator;
  upload(image: { data: Uint8Array; filename: string; mimeType: string; alt: string }): Promise<SavedImage>;
  /** Makes a saved image the site's logo. */
  setLogo?(image: SavedImage): Promise<void>;
  /** Makes a saved image the site's browser-tab icon. */
  setFavicon?(image: SavedImage): Promise<void>;
  /** Cleans up a generated logo before upload (trim, transparent background). */
  prepareLogo?(data: Uint8Array): Promise<{ data: Uint8Array; mimeType: string }>;
}

/** Tools backed by the data layer. Every capability the agent has comes from here. */
export function storeTools(deps: StoreToolDeps): AgentTool[] {
  const tools = [
    // Only what the provider can do: no discount tools where checkout takes no codes.
    ...(deps.commerce ? commerceTools(deps.commerce).filter((t) => deps.commerce!.capabilities?.discountCodes !== false || !/discount/.test(t.name)) : []),
    ...(deps.website ? websiteTools(deps.website) : []),
    ...(deps.forms ? formTools(deps.forms) : []),
    ...(deps.images ? [designerTool(deps.images, deps.commerce)] : []),
    ...(deps.analytics ? [analyticsTool(deps.analytics)] : []),
    ...appTools(deps.apps),
    ...(deps.commerce ? customerTools(deps.commerce, deps.apps) : []),
    ...(deps.extra ?? []),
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
    description: `Ask the Designer (image model ${studio.generator.model}) to create one image: a product photo, homepage hero, section image or banner. Each image costs several cents, so only generate when the merchant asks or clearly wants visuals, and ask before making more than 3 at once. Describe the subject precisely (product, colours, materials, setting). The image goes into the website's media; put the result's \`image\` ({ src, alt }) straight into a section's image field with add_section or update_section. Pass product_id to also make it that product's main photo.`,
    input: z.object({
      description: z.string().min(10).describe("What to show, concretely: subject, colours, materials, setting, mood"),
      purpose: z.enum(["product", "hero", "section", "banner", "logo"]),
      aspect_ratio: z.enum(["1:1", "4:3", "3:4", "3:2", "16:9", "9:16"]).optional().describe("Defaults: product 1:1, hero 16:9, section 4:3, banner 16:9, logo 3:2"),
      alt: z.string().min(1).max(160).describe("Short alt text describing the image for screen readers"),
      product_id: z.string().optional().describe("Product to use this image as the main photo for"),
      use_as_logo: z.boolean().optional().describe("Make this image the site's logo (use purpose: logo, and include the store name if it should appear)"),
      use_as_favicon: z.boolean().optional().describe("Make this image the browser-tab icon: describe a simple, bold mark or monogram that reads at 32 pixels (use purpose: logo, aspect_ratio 1:1)"),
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
        if (!commerce) throw new Error("No payment provider is connected, so the image can't be attached to a product");
        if (!uploaded.publicUrl) throw new Error("The image is saved, but product photos need the site to be live first (publish it), so the payment provider can reach the image");
        const product = (await commerce.listProducts()).find((p) => p.id === i.product_id);
        if (!product) throw new Error(`No product ${i.product_id}`);
        await commerce.updateProduct(i.product_id, { images: [uploaded.publicUrl, ...product.images.filter((u) => u !== uploaded.publicUrl)].slice(0, 8) });
        attachedTo = product.name;
      }
      let usedAsLogo = false;
      if (i.use_as_logo) {
        if (!studio.setLogo) throw new Error("This site can't take a logo from Open Sell");
        await studio.setLogo(uploaded);
        usedAsLogo = true;
      }
      let usedAsFavicon = false;
      if (i.use_as_favicon) {
        if (!studio.setFavicon) throw new Error("This site can't take a browser icon from Open Sell");
        await studio.setFavicon(uploaded);
        usedAsFavicon = true;
      }
      return { url: uploaded.url, image: uploaded.image, attachedToProduct: attachedTo, usedAsLogo, usedAsFavicon };
    },
    display: (r) => ({ image: (r as { url: string }).url }),
  });
}

function analyticsTool(analytics: NonNullable<StoreToolDeps["analytics"]>): AgentTool {
  return defineTool({
    name: "get_store_analytics",
    description:
      "How the store is doing over the last 7, 30 or 90 days, compared with the period before: revenue, orders, average order, visitors, page and product views, conversion, the shopping funnel (product views → add to cart → checkout → orders), top products, pages, referrers, devices and countries, plus fees, refunds, payouts, subscriptions, new customers, form sign-ups and AI spend. Money is in minor units (cents). Visitor stats only exist from when the site started recording them. Use it to answer questions about sales and traffic, and summarise in plain language.",
    input: z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30) }),
    run: (i) => analytics.report(i.days),
  });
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
  track_inventory: z.boolean().optional().describe("Keep stock counts (in the payment provider); sold-out items can't be bought and orders reduce stock"),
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
        "Create a product: one-time, or a subscription when `interval` is set (charged every month, year…). Anything sold as a subscription or membership must have an interval. For sizes, colours and similar choices give `options` (and optionally `variants` with per-variant prices); each variant is sold separately with its own price. Confirm the name, price and billing with the merchant if unclear.",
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
    defineTool({
      name: "mark_order_shipped",
      description:
        "Mark an order as shipped (optionally with the carrier's https tracking link), or not shipped with shipped=false. Shoppers see this on the website's \"find your order\" page and through the shopping assistant. Find the order with list_recent_orders (its id, or its short number).",
      input: z.object({
        order: z.string().describe("The order's id (cs_…) or its short order number"),
        shipped: z.boolean().default(true),
        tracking_url: z.string().regex(/^https:\/\/\S+$/, "Tracking links must start with https://").optional(),
      }),
      run: async (i) => {
        let id = i.order.trim();
        if (!id.startsWith("cs_")) {
          const n = id.replace(/^#/, "").toUpperCase();
          const match = (await commerce.listOrders({ limit: 100 })).find((o) => o.number === n);
          if (!match) throw new Error(`No recent order numbered ${n}`);
          id = match.id;
        }
        const order = await commerce.setOrderShipping(id, i.shipped ? { trackingUrl: i.tracking_url ?? null } : null);
        return { number: order.number, shipped: Boolean(order.shippedAt), trackingUrl: order.trackingUrl ?? null };
      },
    }),
    defineTool({
      name: "list_discounts",
      description: "List the store's discount codes: what each takes off, its limits, how often it's been used, and whether it's on.",
      input: z.object({}),
      run: () => commerce.listDiscounts(),
    }),
    defineTool({
      name: "create_discount",
      description:
        "Create a discount code shoppers type at checkout (e.g. SUMMER20 for 20% off). Give either percent_off or amount_off (minor units: 1000 = $10.00). Optional: only some products, a usage limit, an expiry, a minimum order, first-time customers only. For subscriptions, duration says whether it applies to the first payment (once, the default), every payment (forever) or some months (repeating). Codes can't be edited afterwards: turn one off and make a new one.",
      input: z.object({
        code: z.string().regex(DISCOUNT_CODE, "3–40 letters, digits, dashes or underscores"),
        percent_off: z.number().gt(0).max(100).optional(),
        amount_off: z.number().int().positive().optional().describe("Minor units, in the store's currency"),
        currency: z.string().length(3).optional().describe("For amount_off and minimum_amount; defaults to usd"),
        duration: z.enum(["once", "repeating", "forever"]).optional(),
        duration_in_months: z.number().int().positive().optional(),
        product_ids: z.array(z.string()).max(50).optional().describe("Only these products (prod_…); omit for the whole order"),
        max_redemptions: z.number().int().positive().optional().describe("How many times it can be used in total"),
        expires_at: z.iso.datetime({ offset: true }).optional().describe("When it stops working, ISO 8601 with offset"),
        minimum_amount: z.number().int().positive().optional().describe("Minimum order subtotal, minor units"),
        first_time_only: z.boolean().optional().describe("Only for customers who've never ordered"),
      }),
      run: (i) =>
        commerce.createDiscount({
          code: i.code,
          percentOff: i.percent_off,
          amountOff: i.amount_off,
          currency: i.currency,
          duration: i.duration,
          durationInMonths: i.duration_in_months,
          productIds: i.product_ids,
          maxRedemptions: i.max_redemptions,
          expiresAt: i.expires_at,
          minimumAmount: i.minimum_amount,
          firstTimeOnly: i.first_time_only,
        }),
    }),
    defineTool({
      name: "set_discount_active",
      description: "Turn a discount code off (shoppers can no longer use it) or back on. Find its id with list_discounts.",
      input: z.object({ id: z.string(), active: z.boolean() }),
      run: (i) => commerce.setDiscountActive(i.id, i.active),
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
      description: "List the store's customers (kept in the payment provider), newest first, or search by name or email. Includes where each came from and whether they agreed to marketing email.",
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
        "Add people from an app (registrations, bookings, sign-ups…) to the store's customers in the payment provider, matched by email so nobody is duplicated. The app needs an email field. Give ids, or all: true for every unarchived record. Website forms already do this automatically for each sign-up. Never marks anyone as agreeing to marketing.",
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
        "Create a custom app: a menu section with its own data table and screen. Use it when the merchant needs to track something the payment provider and the website don't cover (bookings, clients, inventory, suppliers, reviews…). Pick the view that fits: calendar for appointments, kanban for things that move through stages, table otherwise. Add up to 4 summary tiles. Apps can talk to the website both ways: a website form (save_site_form) writes records in, and `publish` lets the site show chosen records and fields (e.g. approved reviews) in a `records` section. A `product` widget field links a record to a product.",
      input: AppDefSchema.omit({ managed: true }),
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
        publish: PublishSchema.nullable().optional().describe("What the website may show (records matching `where`, only `fields`); null makes the app private again"),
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
