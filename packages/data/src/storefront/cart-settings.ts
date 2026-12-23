import { z } from "zod";
import type { SiteConfig } from "./site-config.ts";

const Color = z
  .string()
  .regex(/^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%/deg]+\)|[a-zA-Z]+)$/, "a CSS colour like #1a7f37 or rgb(…)")
  .nullable();

/**
 * Look and behaviour of the site's cart drawer. Stored as src/opensell/cart.config.json in
 * the managed EmDash site and read by the drawer on every render. Keep in step with the
 * defaults in apps/harness/storefront (cart.config.json and Cart.astro).
 */
export const CartSettingsSchema = z.object({
  title: z.string().min(1).max(40).default("Your cart"),
  emptyText: z.string().max(140).default("Your cart is empty."),
  continueShoppingLabel: z.string().min(1).max(40).default("Continue shopping"),
  checkoutLabel: z.string().min(1).max(40).default("Checkout"),
  note: z.string().max(200).default("Shipping and taxes are calculated at checkout.").describe("Small print under the subtotal; empty hides it"),
  side: z.enum(["left", "right"]).default("right").describe("Which side the drawer slides in from"),
  width: z.number().int().min(300).max(640).default(420).describe("Drawer width in px on larger screens"),
  openOnAdd: z.boolean().default(true).describe("Open the drawer when something is added"),
  showThumbnails: z.boolean().default(true),
  showQuantityControls: z.boolean().default(true),
  freeShippingThreshold: z
    .number()
    .int()
    .positive()
    .nullable()
    .default(null)
    .describe("Subtotal in minor units (cents) that unlocks free shipping; shows a progress bar. null hides it"),
  freeShippingMessage: z
    .string()
    .max(120)
    .default("Spend {amount} more for free shipping on orders over {threshold}")
    .describe("{amount} is replaced with what's left to spend, {threshold} with the free-shipping minimum"),
  freeShippingReachedMessage: z.string().max(120).default("You've unlocked free shipping"),
  colors: z
    .object({
      background: Color.default(null),
      text: Color.default(null),
      accent: Color.default(null).describe("Checkout button and progress bar"),
      accentText: Color.default(null).describe("Text on the accent colour"),
    })
    .default({ background: null, text: null, accent: null, accentText: null })
    .describe("null uses the site's own theme colours"),
  radius: z.number().int().min(0).max(32).nullable().default(null).describe("Corner radius in px; null uses the site's"),
});
export type CartSettings = z.infer<typeof CartSettingsSchema>;

/** A partial update: top-level keys replace, `colors` merges. */
export const CartSettingsPatchSchema = CartSettingsSchema.partial().extend({
  colors: CartSettingsSchema.shape.colors.unwrap().partial().optional(),
});
export type CartSettingsPatch = z.infer<typeof CartSettingsPatchSchema>;

/** The cart drawer's settings, kept in the site's Open Sell settings under "cart". */
export class CartSettingsStore {
  private config: SiteConfig;

  constructor(config: SiteConfig) {
    this.config = config;
  }

  async get(): Promise<CartSettings> {
    const { cart } = await this.config.get(["cart"]);
    return parseCart(cart ?? null);
  }

  async update(patch: CartSettingsPatch): Promise<CartSettings> {
    const current = await this.get();
    const next = CartSettingsSchema.parse({
      ...current,
      ...patch,
      colors: { ...current.colors, ...patch.colors },
    });
    await this.config.set({ cart: JSON.stringify(next) });
    return next;
  }
}

function parseCart(raw: string | null): CartSettings {
  let saved: unknown = {};
  try {
    if (raw) saved = JSON.parse(raw);
  } catch {}
  const parsed = CartSettingsSchema.safeParse(saved);
  return parsed.success ? parsed.data : CartSettingsSchema.parse({});
}
