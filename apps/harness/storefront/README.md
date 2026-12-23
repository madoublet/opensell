# StoreRig storefront kit

Files under `src/` are synced into the EmDash site StoreRig manages (`sites/default`) at the
same paths. New files are copied. Files StoreRig installed earlier are upgraded only if nobody has
edited them since; the hashes are tracked in the site's `.storerig/kit.json`. Edited files are kept.

| File | Purpose |
| --- | --- |
| `src/lib/storerig/cart-client.ts` | Cart engine: state in `localStorage`, all communication through DOM events |
| `src/components/storerig/Cart.astro` | Header cart button + slide-out drawer, a view over the engine |
| `src/storerig/cart.config.json` | Drawer look and wording. StoreRig's assistant edits it (`update_cart_settings`); read on every render |
| `src/lib/storerig/stripe.ts` | Server-only Stripe REST calls; reads `STRIPE_SECRET_KEY`, passed in by StoreRig |
| `src/pages/api/storerig/products.ts` | Product names, prices and images for the drawer |
| `src/pages/api/storerig/cart.ts` | Creates a multi-item Stripe Checkout Session |
| `src/pages/cart/add/[product].ts` | Without JavaScript, `/cart/add/<id>` checks out that one product |
| `src/middleware.ts` | Lets the StoreRig harness preview public pages in an iframe |

## Cart events

Any script or component on the site can drive and observe the cart through `CustomEvent`s on
`document`. Commands can also be dispatched from any element with `bubbles: true`.

Commands:

| Event | `detail` |
| --- | --- |
| `storerig:cart:add` | `{ product, quantity?, open? }` (`open` defaults to the drawer's `openOnAdd`) |
| `storerig:cart:remove` | `{ product }` |
| `storerig:cart:set-quantity` | `{ product, quantity }` (0 removes) |
| `storerig:cart:clear` | |
| `storerig:cart:open` / `close` / `toggle` | |
| `storerig:checkout` | Redirects to Stripe Checkout with everything in the cart |

Notifications:

| Event | `detail` |
| --- | --- |
| `storerig:cart:changed` | `{ lines, count, reason, product? }`. `reason`: `add`, `remove`, `set-quantity`, `clear`, `sync` (another tab), `checkout-complete` |
| `storerig:cart:opened` / `closed` | |
| `storerig:checkout:started` | `{ lines }` |
| `storerig:checkout:failed` | `{ error }` |

Markup hooks (no script needed):

```html
<a href="/cart/add/prod_123">Add to cart</a>          <!-- falls back to direct checkout without JS -->
<button data-storerig-add="prod_123">Add to cart</button>
<button data-storerig-cart-open>Cart</button>
<span data-storerig-cart-count></span>                 <!-- live count, hidden at 0 -->
```

There's also `window.StoreRig.cart` (`add`, `remove`, `setQuantity`, `clear`, `open`, `close`,
`checkout`, `getLines`, `getCount`) for scripts that prefer calls to events.

```js
document.addEventListener("storerig:cart:changed", (e) => console.log("cart now has", e.detail.count));
document.dispatchEvent(new CustomEvent("storerig:cart:add", { detail: { product: "prod_123", quantity: 2 } }));
```
