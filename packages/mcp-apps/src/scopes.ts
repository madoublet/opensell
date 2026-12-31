/**
 * What an app may ask for (docs/apps.md → Scopes). Each scope gates which tools an app can call
 * and which store data Open Sell may attach to a call. Write scopes are designed but not built:
 * a manifest asking for one is refused until proposals (changes applied through Open Sell's own
 * tools, so they land in History) exist.
 */
export const SCOPES = {
  "site:read": { label: "Read your website's pages and settings", sensitive: false, supported: true },
  "site:write": { label: "Propose changes to your website", sensitive: false, supported: false },
  "themes:read": { label: "See your theme and brand colours", sensitive: false, supported: true },
  "themes:write": { label: "Change your theme or brand colours", sensitive: false, supported: false },
  "products:read": { label: "Read your products, prices and stock", sensitive: false, supported: true },
  "products:write": { label: "Change products, prices and stock", sensitive: false, supported: false },
  "orders:read": { label: "Read orders, without names, emails or addresses", sensitive: false, supported: true },
  "orders:pii": { label: "See buyers' names, emails and shipping addresses", sensitive: true, supported: true },
  "customers:read": { label: "Read your customer records", sensitive: true, supported: true },
  "customers:contact": { label: "Get the emails of customers who agreed to marketing", sensitive: true, supported: true },
  "analytics:read": { label: "Read your dashboard's totals", sensitive: false, supported: true },
  "storefront:islands": { label: "Show content on your website", sensitive: false, supported: true },
} as const;

export type Scope = keyof typeof SCOPES;
export const SCOPE_IDS = Object.keys(SCOPES) as [Scope, ...Scope[]];

/**
 * Store data Open Sell can attach to a call (a tool's `context`), and the scope each needs. The
 * data is fetched for that call only and sent in the request's `_meta`, never cached for the app.
 */
export const CONTEXTS = {
  store: { scope: null, label: "Your store's name, address and currency" },
  site: { scope: "site:read", label: "Your website's pages and settings" },
  theme: { scope: "themes:read", label: "Your theme and brand colours" },
  products: { scope: "products:read", label: "Your products" },
  "orders.recent": { scope: "orders:read", label: "Recent orders (names and emails only with orders:pii)" },
  customers: { scope: "customers:read", label: "Your customers" },
  "customers.opted_in": { scope: "customers:contact", label: "Customers who agreed to marketing email" },
  analytics: { scope: "analytics:read", label: "Your dashboard's totals for the last 30 days" },
} as const satisfies Record<string, { scope: Scope | null; label: string }>;

export type ContextName = keyof typeof CONTEXTS;
export const CONTEXT_NAMES = Object.keys(CONTEXTS) as [ContextName, ...ContextName[]];
