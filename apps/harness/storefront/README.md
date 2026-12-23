# Open Sell storefront kit

Files under `src/` are synced into the EmDash site Open Sell manages (`sites/default`) at the
same paths. New files are copied. Files Open Sell installed earlier are upgraded only if nobody has
edited them since; the hashes are tracked in the site's `.opensell/kit.json`. Edited files are kept.

| File | Purpose |
| --- | --- |
| `src/lib/opensell/cart-client.ts` | Cart engine: state in `localStorage`, all communication through DOM events |
| `src/components/opensell/Cart.astro` | Header cart button + slide-out drawer, a view over the engine |
| `src/opensell/cart.config.json` | Drawer look and wording. Open Sell's assistant edits it (`update_cart_settings`); read on every render |
| `src/lib/opensell/stripe.ts` | Server-only Stripe REST calls; reads `STRIPE_SECRET_KEY`, passed in by Open Sell |
| `src/pages/api/opensell/products.ts` | Product names, prices and images for the drawer |
| `src/pages/api/opensell/cart.ts` | Creates a multi-item Stripe Checkout Session |
| `src/pages/cart/add/[product].ts` | Without JavaScript, `/cart/add/<id>` checks out that one product |
| `src/middleware.ts` | Lets the Open Sell harness preview public pages in an iframe |

## Cart events

Any script or component on the site can drive and observe the cart through `CustomEvent`s on
`document`. Commands can also be dispatched from any element with `bubbles: true`.

Commands:

| Event | `detail` |
| --- | --- |
| `opensell:cart:add` | `{ product, quantity?, open? }` (`open` defaults to the drawer's `openOnAdd`) |
| `opensell:cart:remove` | `{ product }` |
| `opensell:cart:set-quantity` | `{ product, quantity }` (0 removes) |
| `opensell:cart:clear` | |
| `opensell:cart:open` / `close` / `toggle` | |
| `opensell:checkout` | Redirects to Stripe Checkout with everything in the cart |

Notifications:

| Event | `detail` |
| --- | --- |
| `opensell:cart:changed` | `{ lines, count, reason, product? }`. `reason`: `add`, `remove`, `set-quantity`, `clear`, `sync` (another tab), `checkout-complete` |
| `opensell:cart:opened` / `closed` | |
| `opensell:checkout:started` | `{ lines }` |
| `opensell:checkout:failed` | `{ error }` |

Markup hooks (no script needed):

```html
<a href="/cart/add/prod_123">Add to cart</a>          <!-- falls back to direct checkout without JS -->
<button data-opensell-add="prod_123">Add to cart</button>
<button data-opensell-cart-open>Cart</button>
<span data-opensell-cart-count></span>                 <!-- live count, hidden at 0 -->
```

There's also `window.OpenSell.cart` (`add`, `remove`, `setQuantity`, `clear`, `open`, `close`,
`checkout`, `getLines`, `getCount`) for scripts that prefer calls to events.

```js
document.addEventListener("opensell:cart:changed", (e) => console.log("cart now has", e.detail.count));
document.dispatchEvent(new CustomEvent("opensell:cart:add", { detail: { product: "prod_123", quantity: 2 } }));
```
