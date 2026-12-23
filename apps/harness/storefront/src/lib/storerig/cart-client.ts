// Added by StoreRig: the cart engine. Framework-free; talks to the rest of the site only
// through DOM custom events on `document`, so any component can drive or observe the cart.
//
// Commands (dispatch from any element; they bubble to document):
//   storerig:cart:add           { product, quantity?, open? }
//   storerig:cart:remove        { product }
//   storerig:cart:set-quantity  { product, quantity }
//   storerig:cart:clear
//   storerig:cart:open | storerig:cart:close | storerig:cart:toggle
//   storerig:checkout           redirects to Stripe Checkout with everything in the cart
//
// Notifications (listen on document):
//   storerig:cart:changed       { lines, count, reason, product? }
//   storerig:cart:opened | storerig:cart:closed
//   storerig:checkout:started   { lines }
//   storerig:checkout:failed    { error }
//
// Markup hooks (no JavaScript needed by the page):
//   <a href="/cart/add/prod_123">             add to cart (falls back to direct checkout without JS)
//   <button data-storerig-add="prod_123">      add to cart
//   <button data-storerig-cart-open>           open the cart
//   <span data-storerig-cart-count></span>     live item count (hidden when 0)

export interface CartLine {
  product: string;
  quantity: number;
}

export type ChangeReason = "add" | "remove" | "set-quantity" | "clear" | "sync" | "checkout-complete";

const KEY = "storerig-cart";
const MAX_QTY = 99;
let isOpen = false;

const emit = (name: string, detail?: unknown) => document.dispatchEvent(new CustomEvent(name, { detail }));

export function getLines(): CartLine[] {
  try {
    const lines = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(lines) ? lines.filter((l) => typeof l?.product === "string" && l.quantity > 0) : [];
  } catch {
    return [];
  }
}

export const getCount = () => getLines().reduce((n, l) => n + l.quantity, 0);

function save(lines: CartLine[], reason: ChangeReason, product?: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify(lines));
  } catch {}
  emit("storerig:cart:changed", { lines, count: lines.reduce((n, l) => n + l.quantity, 0), reason, product });
}

export function add(product: string, quantity = 1) {
  const lines = getLines();
  const line = lines.find((l) => l.product === product);
  if (line) line.quantity = Math.min(MAX_QTY, line.quantity + quantity);
  else lines.push({ product, quantity: Math.min(MAX_QTY, quantity) });
  save(lines, "add", product);
}

export function setQuantity(product: string, quantity: number) {
  const lines = getLines()
    .map((l) => (l.product === product ? { ...l, quantity: Math.min(MAX_QTY, Math.floor(quantity)) } : l))
    .filter((l) => l.quantity > 0);
  save(lines, quantity > 0 ? "set-quantity" : "remove", product);
}

export const remove = (product: string) => setQuantity(product, 0);
export const clear = () => save([], "clear");

export function open() {
  if (isOpen) return;
  isOpen = true;
  emit("storerig:cart:opened");
}

export function close() {
  if (!isOpen) return;
  isOpen = false;
  emit("storerig:cart:closed");
}

export const isCartOpen = () => isOpen;

/** Sends the cart to Stripe Checkout and redirects there. */
export async function checkout() {
  const lines = getLines();
  emit("storerig:checkout:started", { lines });
  try {
    const res = await fetch("/api/storerig/cart", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: lines, returnTo: location.pathname }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Checkout failed");
    location.href = body.url;
  } catch (err) {
    emit("storerig:checkout:failed", { error: err instanceof Error ? err.message : String(err) });
  }
}

/** Wires the command events, markup hooks and cross-tab sync. Safe to call more than once. */
export function init(options: { openOnAdd: boolean }) {
  const w = window as Window & { __storerigCart?: boolean };
  if (w.__storerigCart) return;
  w.__storerigCart = true;

  const on = (name: string, fn: (detail: any) => void) =>
    document.addEventListener(name, (e) => fn((e as CustomEvent).detail ?? {}));
  on("storerig:cart:add", (d) => {
    if (!d.product) return;
    add(d.product, d.quantity ?? 1);
    if (d.open ?? options.openOnAdd) open();
  });
  on("storerig:cart:remove", (d) => d.product && remove(d.product));
  on("storerig:cart:set-quantity", (d) => d.product && setQuantity(d.product, Number(d.quantity)));
  on("storerig:cart:clear", clear);
  on("storerig:cart:open", open);
  on("storerig:cart:close", close);
  on("storerig:cart:toggle", () => (isOpen ? close() : open()));
  on("storerig:checkout", checkout);

  // Markup hooks: translate clicks into command events so every path goes through one place.
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const el = e.target as Element;
    const addEl = el.closest?.<HTMLElement>("[data-storerig-add]");
    const link = el.closest?.<HTMLAnchorElement>('a[href*="/cart/add/"]');
    const product = addEl?.dataset.storerigAdd ?? (link ? new URL(link.href, location.href).pathname.split("/cart/add/")[1]?.split("/")[0] : undefined);
    if (product) {
      e.preventDefault();
      (addEl ?? link)!.dispatchEvent(new CustomEvent("storerig:cart:add", { bubbles: true, detail: { product } }));
      return;
    }
    if (el.closest?.("[data-storerig-cart-open]")) {
      e.preventDefault();
      open();
    }
  });

  // Live counts anywhere on the page.
  const paint = () => {
    const count = getCount();
    for (const el of document.querySelectorAll<HTMLElement>("[data-storerig-cart-count]")) {
      el.textContent = String(count);
      el.hidden = count === 0;
    }
  };
  document.addEventListener("storerig:cart:changed", paint);

  // Keep tabs in sync.
  window.addEventListener("storage", (e) => e.key === KEY && emit("storerig:cart:changed", { lines: getLines(), count: getCount(), reason: "sync" }));

  // Back from a successful Stripe checkout: empty the cart.
  if (new URLSearchParams(location.search).get("order") === "success" && getLines().length) save([], "checkout-complete");
  paint();

  (window as unknown as { StoreRig: unknown }).StoreRig = { cart: { add, remove, setQuantity, clear, open, close, checkout, getLines, getCount } };
}
