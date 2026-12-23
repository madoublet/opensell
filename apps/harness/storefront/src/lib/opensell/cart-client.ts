// Added by Open Sell: the cart engine. Framework-free; talks to the rest of the site only
// through DOM custom events on `document`, so any component can drive or observe the cart.
//
// Commands (dispatch from any element; they bubble to document):
//   opensell:cart:add           { product, quantity?, open? }
//   opensell:cart:remove        { product }
//   opensell:cart:set-quantity  { product, quantity }
//   opensell:cart:clear
//   opensell:cart:open | opensell:cart:close | opensell:cart:toggle
//   opensell:checkout           redirects to Stripe Checkout with everything in the cart
//
// Notifications (listen on document):
//   opensell:cart:changed       { lines, count, reason, product? }
//   opensell:cart:opened | opensell:cart:closed
//   opensell:checkout:started   { lines }
//   opensell:checkout:failed    { error }
//
// Markup hooks (no JavaScript needed by the page):
//   <a href="/cart/add/prod_123">             add to cart (falls back to direct checkout without JS)
//   <button data-opensell-add="prod_123">      add to cart
//   <button data-opensell-cart-open>           open the cart
//   <span data-opensell-cart-count></span>     live item count (hidden when 0)

export interface CartLine {
  product: string;
  quantity: number;
}

export type ChangeReason = "add" | "remove" | "set-quantity" | "clear" | "sync" | "checkout-complete";

const KEY = "opensell-cart";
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
  emit("opensell:cart:changed", { lines, count: lines.reduce((n, l) => n + l.quantity, 0), reason, product });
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
  emit("opensell:cart:opened");
}

export function close() {
  if (!isOpen) return;
  isOpen = false;
  emit("opensell:cart:closed");
}

export const isCartOpen = () => isOpen;

/** Sends the cart to Stripe Checkout and redirects there. */
export async function checkout() {
  const lines = getLines();
  emit("opensell:checkout:started", { lines });
  try {
    const res = await fetch("/api/opensell/cart", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: lines, returnTo: location.pathname }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Checkout failed");
    location.href = body.url;
  } catch (err) {
    emit("opensell:checkout:failed", { error: err instanceof Error ? err.message : String(err) });
  }
}

/** Wires the command events, markup hooks and cross-tab sync. Safe to call more than once. */
export function init(options: { openOnAdd: boolean }) {
  const w = window as Window & { __opensellCart?: boolean };
  if (w.__opensellCart) return;
  w.__opensellCart = true;

  const on = (name: string, fn: (detail: any) => void) =>
    document.addEventListener(name, (e) => fn((e as CustomEvent).detail ?? {}));
  on("opensell:cart:add", (d) => {
    if (!d.product) return;
    add(d.product, d.quantity ?? 1);
    if (d.open ?? options.openOnAdd) open();
  });
  on("opensell:cart:remove", (d) => d.product && remove(d.product));
  on("opensell:cart:set-quantity", (d) => d.product && setQuantity(d.product, Number(d.quantity)));
  on("opensell:cart:clear", clear);
  on("opensell:cart:open", open);
  on("opensell:cart:close", close);
  on("opensell:cart:toggle", () => (isOpen ? close() : open()));
  on("opensell:checkout", checkout);

  // Markup hooks: translate clicks into command events so every path goes through one place.
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const el = e.target as Element;
    const addEl = el.closest?.<HTMLElement>("[data-opensell-add]");
    const link = el.closest?.<HTMLAnchorElement>('a[href*="/cart/add/"]');
    const product = addEl?.dataset.opensellAdd ?? (link ? new URL(link.href, location.href).pathname.split("/cart/add/")[1]?.split("/")[0] : undefined);
    if (product) {
      e.preventDefault();
      (addEl ?? link)!.dispatchEvent(new CustomEvent("opensell:cart:add", { bubbles: true, detail: { product } }));
      return;
    }
    if (el.closest?.("[data-opensell-cart-open]")) {
      e.preventDefault();
      open();
    }
  });

  // Live counts anywhere on the page.
  const paint = () => {
    const count = getCount();
    for (const el of document.querySelectorAll<HTMLElement>("[data-opensell-cart-count]")) {
      el.textContent = String(count);
      el.hidden = count === 0;
    }
  };
  document.addEventListener("opensell:cart:changed", paint);

  // Keep tabs in sync.
  window.addEventListener("storage", (e) => e.key === KEY && emit("opensell:cart:changed", { lines: getLines(), count: getCount(), reason: "sync" }));

  // Back from a successful Stripe checkout: empty the cart.
  if (new URLSearchParams(location.search).get("order") === "success" && getLines().length) save([], "checkout-complete");
  paint();

  (window as unknown as { OpenSell: unknown }).OpenSell = { cart: { add, remove, setQuantity, clear, open, close, checkout, getLines, getCount } };
}
