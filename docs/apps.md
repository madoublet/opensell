# Open Sell apps

Status: **phases 1–3 built** (December 2026): tools, islands and screens, in `packages/mcp-apps` (host, policy gate, MCP client, manifest, keys, network rules) with the harness parts in `apps/harness/src/lib/app-host.ts`, `pages/api/mcp-apps/` and the Apps page. A sample app is in `examples/reviews-app`; how to build one is in `docs/building-apps.md`. Differences from the design below are listed under **As built**.

## Principles

1. **MCP is the only door.** An app is an MCP server hosted by its publisher. Open Sell is always the MCP *client*: it calls the app; the app never calls the store, its site, Stripe or Open Sell. There are no app API keys for the store, no webhooks into Open Sell and no app code running on the storefront.
2. **Open Sell decides, not the model.** Every call to an app passes a deterministic policy check (manifest, grant, scopes, rate limits) in code. The assistant can't grant itself anything, and nothing an app returns can change what it's allowed to do.
3. **Consent is specific and pinned.** The merchant approves an exact manifest: its scopes, tools, UI and network access. Anything that widens it needs approval again.
4. **The store stays fast and locked down.** Apps change what shoppers see only through content Open Sell renders itself (islands). The storefront's Content-Security-Policy (`script-src 'self'`) doesn't change because of an app.
5. **Least data.** Apps get only the data a call needs, chosen by Open Sell from the granted scopes, never a database or an account.

## Architecture

```
            merchant
               │  chat / screens
        ┌──────▼───────────────────────────────────────────────┐
        │ Open Sell                                            │
        │  assistant ─┐                                        │
        │  app screens│(sandboxed iframes, MCP Apps)           │
        │             ▼                                        │
        │   POLICY GATE ── grant store (manifest snapshot,     │
        │   (code, not AI)   scopes, tool hashes, keys)        │
        │             │                                        │
        │        MCP client ──── audit log, rate limits        │
        └─────────────┼────────────────────────────────────────┘
                      │ HTTPS, Streamable HTTP, signed per install
               ┌──────▼──────┐
               │ App's MCP   │  (publisher-hosted)
               │ server      │
               └─────────────┘
        Publish: Open Sell calls the app's render tools → islands baked
        into the static site → Cloudflare. Shoppers never reach the app.
```

The three things an app can offer, all optional (an app needs at least one):

| Capability | What it is | Who sees it |
|---|---|---|
| **Tools** | MCP tools the assistant (and the app's own screens) can call | the merchant, through the assistant |
| **Islands** | Storefront content rendered at publish from an MCP tool | shoppers |
| **Screens** | Admin UI as MCP Apps UI resources, shown in sandboxed iframes inside Open Sell | the merchant |
| **Launch URL** | A link that opens the app's own site in a new tab, with a signed launch token | the merchant |

## Islands vs web components

| | Islands rendered by Open Sell (recommended for the storefront) | Sandboxed iframe UI (MCP Apps; recommended for admin screens) | Web components / app scripts (not recommended) |
|---|---|---|---|
| Third-party code on the storefront | none | none (admin only) | yes |
| Can read cart, storage, other scripts | no | no (separate origin, sandboxed) | yes |
| Contact with the app | MCP, at publish time | MCP, through Open Sell's bridge | direct, from the shopper's browser |
| Network access | none from the page | only through the bridge (CSP `connect-src 'none'`) | needs CSP exceptions |
| Speed and SEO | static HTML, themed, indexable | n/a | extra JS, layout shift |
| Interactivity | none in v1 (links, forms via Open Sell sections) | full, inside the frame | full |
| Fits "MCP only" | yes | yes | no |

**Decision:** storefront islands are declarative and rendered by Open Sell; admin screens are MCP Apps UI resources in sandboxed iframes. Web components stay an implementation detail of Open Sell's own code, never a way to run app code. If shoppers ever need interactive app UI (for example, a live booking calendar), add it later as an iframe island behind a separate, clearly worded scope (`storefront:interactive`) with its own frame CSP.

### How an island works

1. The manifest declares an island: a slot (where it can go), a render tool and the scopes the render may use.
2. The merchant (or assistant) places it like a section: `{ type: "app", app: "com.example.reviews", island: "product-reviews" }`.
3. When the site builds, Open Sell calls the render tool with the slot's context, limited to what the island's scopes allow (for example, the product's id and name for a product-page island, never customer data unless granted).
4. The tool returns **data in a declared island format**, validated against a schema:
   - `blocks`: a small set of typed blocks Open Sell draws with theme tokens (heading, text, rating, list, image, button link, table); or
   - `html`: restricted markup that passes Open Sell's sanitizer (no scripts, handlers, iframes, forms or styles; https links and images only), styled only by classes Open Sell provides.
5. Open Sell caches the result per page, so a slow or failing app never breaks a publish: it keeps the last good render, or leaves the island out.
6. Islands refresh when the site republishes. An app can declare `refresh: "hourly" | "daily"`, and Open Sell re-renders and republishes on that schedule if the content changed.

Images an island returns are copied into the site's media at build time, so shoppers' browsers never contact the app.

### How screens work (admin)

- A tool declares a UI resource (MCP Apps: a `ui://` HTML resource linked from the tool's metadata). **Confirm the current MCP Apps specification before building.** It's a recent extension; the shape below follows its published direction.
- Open Sell renders it in an iframe on a separate origin with `sandbox="allow-scripts"` (no same-origin, top navigation, popups or forms) and a frame CSP of `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data: blob:; connect-src 'none'`.
- The frame talks only through a `postMessage` JSON-RPC bridge that Open Sell implements. It can call **that app's own tools**, each going through the same policy gate, and receive results. It can't call other apps, Open Sell's API or the network.
- Open Sell supplies theme tokens (light/dark) so screens look native.

## Manifest

Hosted by the publisher at a stable HTTPS URL, served as `application/json`, and signed (see Security). The install link is `opensell://install?manifest=<url>` or a URL pasted into Open Sell.

```json
{
  "$schema": "https://opensell.dev/schemas/app-manifest/v1.json",
  "manifestVersion": 1,
  "id": "com.example.reviews",
  "name": "Example Reviews",
  "version": "1.4.0",
  "description": "Collect reviews from buyers and show them on product pages.",
  "publisher": {
    "name": "Example Ltd",
    "url": "https://example.com",
    "support": "mailto:support@example.com",
    "privacyPolicy": "https://example.com/privacy",
    "keys": "https://example.com/.well-known/opensell-keys.json"
  },
  "icon": "https://example.com/icon-256.png",

  "mcp": {
    "url": "https://mcp.example.com/opensell",
    "transport": "streamable-http",
    "auth": "install-assertion",
    "tools": [
      {
        "name": "list_reviews",
        "description": "Reviews for a product, newest first.",
        "inputSchemaHash": "sha256-9b2c…",
        "scopes": ["products:read"],
        "destructive": false
      },
      {
        "name": "request_reviews",
        "description": "Email buyers of recent orders asking for a review.",
        "inputSchemaHash": "sha256-71fe…",
        "scopes": ["orders:read", "customers:contact"],
        "destructive": true,
        "context": ["orders.recent", "customers.email"]
      }
    ]
  },

  "islands": [
    {
      "id": "product-reviews",
      "label": "Product reviews",
      "slots": ["product.below-details", "page.section"],
      "render": "render_reviews",
      "format": "blocks",
      "scopes": ["products:read"],
      "refresh": "hourly"
    }
  ],

  "screens": [
    { "id": "inbox", "label": "Reviews", "tool": "open_review_inbox", "placement": "menu" }
  ],

  "launchUrl": "https://app.example.com/opensell/launch",

  "scopes": {
    "products:read": "Show reviews next to the right product.",
    "orders:read": "Find buyers of recent orders to ask for a review.",
    "customers:contact": "Email buyers who agreed to hear from you."
  }
}
```

| Field | Notes |
|---|---|
| `id` | Reverse-DNS, unique and permanent. It's the grant's key. |
| `version` | Semver. A new version with the same permissions applies automatically (see re-approval). |
| `publisher.keys` | A JWKS of the publisher's signing keys, used for manifest signatures and launch handshakes. |
| `mcp.auth` | `install-assertion` (Open Sell signs each request; the default) or `oauth` (the merchant links an account the app runs; MCP authorization with OAuth 2.1 + PKCE). |
| `tools[].inputSchemaHash` | Hash of the tool's input schema as served by the MCP server. Open Sell checks the live `tools/list` matches before every session. |
| `tools[].scopes` | The scopes a call to this tool needs; checked on every call. |
| `tools[].context` | Store data Open Sell may attach to the call, by name; each name needs its scope. |
| `islands[].format` | `blocks` (preferred) or `html` (sanitized). |
| `scopes` | Every scope the app asks for, each with a one-line reason shown at consent. |

There's no "network" field for app code, because no app code runs in the store or in Open Sell's own pages. The only network destination is `mcp.url`; islands and screens can't make requests.

## Scopes

| Scope | Lets the app | Notes |
|---|---|---|
| `site:read` | read pages and site settings | |
| `site:write` | propose page and section changes | applied through Open Sell's website tools and recorded in History, so they can be undone |
| `themes:read` / `themes:write` | read / switch the theme or brand colours | |
| `products:read` / `products:write` | read / change products, prices and stock | writes go through Open Sell's product tools |
| `orders:read` | read orders **without** names, emails or addresses | |
| `orders:pii` | include buyers' names, emails and shipping addresses | sensitive: shown with a warning |
| `customers:read` | read customer records | sensitive |
| `customers:contact` | get emails of customers who **opted in to marketing** only | sensitive; never returns people who didn't opt in |
| `analytics:read` | read the dashboard's aggregates | no visitor-level data exists |
| `storefront:islands` | place islands on the website | implied by declaring islands |

Writes never hand the app a capability. A `*:write` tool returns a proposed change, and Open Sell applies it through its own validated tools (the same ones the assistant uses), so it lands in History and can be undone.

## Install, consent and re-approval

1. **Fetch**: Open Sell fetches the manifest over HTTPS (no redirects to other hosts; at most 64 KB), checks the signature against `publisher.keys`, and validates the schema.
2. **Inspect**: it connects to `mcp.url`, runs `initialize` and `tools/list`, and checks each declared tool exists with the declared schema hash. Undeclared tools are a refusal.
3. **Consent screen**, in plain words: what the app is, each scope with its reason, each tool (destructive ones marked), where islands can appear, which screens it adds, and that data goes only to `mcp.url`'s host.
4. **Grant**: on approval Open Sell stores the **manifest snapshot and its hash**, tool name → schema hash, the granted scopes, the install's key pair and a pairwise site id (see Security). The grant lives in Open Sell's database; the private key is encrypted at rest.
5. **Install handshake**: Open Sell sends the app a signed `install` call (an MCP tool every app implements: `opensell_install`) with the install's public key and pairwise site id, so the app can verify future calls. `opensell_uninstall` is called on removal.

**Re-checks:** the manifest is re-fetched daily and when a call reports a new server version (MCP `initialize` → `serverInfo.version`); `tools/list` is compared at the start of each session. Before an app's tools are called or its islands rendered (including at every publish), the grant must be current.

**Re-approval rules:**

| Change | Result |
|---|---|
| New scope, new tool, changed tool description or schema, new island slot, new screen, different `mcp.url` host | App is **paused** until the merchant re-approves; its islands keep their last render, and its tools aren't offered to the assistant. |
| Removed scope/tool/island, new version with identical permissions | Applied automatically and logged. |
| Signature fails, or the manifest is unreachable for 7 days | App paused; merchant told. |

**Kill switch:** "Turn off" pauses an app instantly: no calls, islands removed at the next publish, keys revoked.

## Runtime: the policy gate

Every call (from the assistant, a screen or an island render) goes through one function:

```
callAppTool(appId, tool, args, origin):
  grant = grants.get(appId)               → refuse if none, paused or revoked
  assert manifestHash(current) == grant.manifestHash
  assert tool in grant.tools and schemaHash(tool) == grant.tools[tool]
  assert grant.scopes ⊇ manifest.tools[tool].scopes
  if tool.destructive and origin == "assistant": require the merchant's confirmation in chat
  rateLimit(appId, tool)                  → per app and per tool
  args = validate(args, schema)           → reject unknown fields
  args.context = attachContext(tool.context, grant.scopes)   → only declared, granted data
  token = signInstallAssertion(grant, tool, scopes)
  result = mcp.call(appId, tool, args, token, timeout=15s, maxBytes=256KB)
  audit.log(appId, tool, origin, argsHash, resultSize, outcome)
  return asUntrustedData(result)          → never treated as instructions
```

**Prompt injection:** tool descriptions are pinned at consent, so an approved tool can't later change its description to steer the assistant. Results are passed to the model as quoted data with a reminder that they're untrusted. App output can never trigger another app's tools, or Open Sell's own destructive tools, without the merchant.

**Audit:** every call is recorded (app, tool, origin, time, outcome, sizes; arguments hashed, not stored) and shown on the app's page and in History.

## Security

**Authenticating Open Sell to the app (install assertion).** Each call carries `Authorization: Bearer <jwt>` signed with the install's private key (Ed25519):

```json
{ "iss": "opensell:install:<install id>", "sub": "<pairwise site id>", "aud": "https://mcp.example.com/opensell",
  "scope": "products:read", "tool": "list_reviews", "iat": 1766600000, "exp": 1766600060, "jti": "<random>" }
```

The app verifies it with the public key from the install handshake, checks `aud` is its own URL and `exp` is under 60 seconds away, and rejects reused `jti`s. Tokens are audience-bound, so one captured for one app is useless to another.

**Apps with their own accounts (`mcp.auth: "oauth"`).** For an email or shipping provider where the merchant already has an account, follow MCP's authorization spec: OAuth 2.1 with PKCE, the app's authorization server, resource indicators so tokens are bound to `mcp.url`, and short-lived access tokens with refresh tokens encrypted in Open Sell's database.

**Site id.** Each app gets a **pairwise id** (`HMAC(open sell secret, app id)`), so two apps can't tell they're installed on the same store, and the id alone proves nothing. Identity always comes from the signed assertion.

**Launch URL.** Opening the app's site passes `?token=<jwt>`: signed by the install key, `aud` = app id, 60-second expiry, single use, carrying the pairwise site id. The app verifies it and starts its own session; it never trusts a bare site id.

**Manifest integrity.** Manifests are signed (detached JWS in `/.well-known/opensell-manifest.sig` or a `signature` field) with a key from `publisher.keys`. Open Sell pins the publisher's key at install; a key change needs re-approval. Unsigned manifests are allowed only as "unverified" with a clear warning (useful for development).

**Transport and outbound rules.**
- HTTPS only, to the manifest's `mcp.url` host only.
- No redirects to other hosts.
- Private, loopback, link-local and cloud-metadata addresses are refused (checked after DNS resolution, to stop DNS rebinding).
- 15-second timeout, 256 KB response cap, and at most 4 concurrent calls per app.

**Data handling.** Context is attached per call and never cached by Open Sell for the app. PII scopes are separate and marked; `customers:contact` returns only opted-in people. The consent screen links the app's privacy policy. On uninstall Open Sell deletes its keys and grant and calls `opensell_uninstall`, so the app can delete its copy.

**Storefront.** Islands are static HTML rendered by Open Sell, so the site's CSP, rate limits and CSRF rules are unchanged, and app images are copied into the site's media. A broken or malicious app can at worst show wrong text on its island; it can't run code, read the cart, contact shoppers' browsers or reach the Worker.

**Screens.** Separate origin, `sandbox` without `allow-same-origin`, `connect-src 'none'`. The bridge exposes only that app's tools through the policy gate.

## Phases

1. **Tools only:** manifest, consent, grants, install assertion, policy gate, audit log, assistant integration. Proves "MCP is the only door".
2. **Islands:** `blocks` format, slots on product pages and as a page section, render at publish with caching, scheduled refresh.
3. **Screens:** MCP Apps UI resources in sandboxed iframes with the bridge (after confirming the spec).
4. **OAuth-linked apps, a signed registry and `storefront:interactive`** iframe islands, if needed.

## As built

- **Install by URL only**, no registry. Unsigned manifests install as "unverified" with a warning. Signing is a `signature` field: a detached EdDSA JWS over the canonical JSON (keys sorted) of the manifest without it, checked against `publisher.keys` (a JWKS). The `.well-known/opensell-manifest.sig` variant isn't implemented.
- **Write scopes** (`site:write`, `themes:write`, `products:write`) and **`oauth` apps** are refused at install until proposals and account linking exist.
- **Tool descriptions are pinned as served**: each declared tool's live description must equal the manifest's, and its input schema hash must match. Every live tool must be declared, except the handshake tools.
- **Who can call what**: island render tools only from island renders; screen tools only to open their screen; other tools by MCP Apps visibility (`model` for the assistant, `app` for the app's screens).
- **Destructive tools** called by the assistant return `needs_approval`. The merchant's Approve button (an approval held in memory for 10 minutes) lets that exact call (same arguments) through once.
- **Context** goes in the request's `_meta["dev.opensell/context"]`, by name: `store`, `site`, `theme`, `products`, `orders.recent` (names, emails and addresses only with `orders:pii`), `customers`, `customers.opted_in`, `analytics`.
- **Placing islands**: an `app` section (`{ type: "app", app, island }`, slot `page.section`), or `site.productIslands` (slot `product.below-details`).
  - A render gets `{ slot, product? }`, with the product's id and name only if the island has `products:read`.
  - Renders are cached in `mcp_app_islands` and refreshed at every publish (failures keep the last good render) and in the 5-minute background check when `refresh` is due. If one changed, the site republishes.
  - Images are copied into `media/`.
  - An app that is turned off loses its islands at the next publish. Uninstalling also removes its placements.
- **Screens** run in a `srcdoc` iframe with `sandbox="allow-scripts"` (an opaque origin, no `allow-same-origin`). This is the spec's direct-iframe host shape rather than its two-origin web proxy, because Open Sell has no second origin to serve a proxy from.
  - A CSP meta tag is the frame's first element: the spec's restrictive default, widened only by declared https domains.
  - The bridge handles `ui/initialize`, `tools/call` (this app's tools, origin `screen`), `ui/open-link` (https only), size changes and theme updates. `ui/message` isn't supported yet.
- **Master key**: install keys are encrypted with `OPENSELL_APPS_KEY` (64 hex) or `sites/store/.opensell/apps.key` (0600, created on first use).
- **Local development**: `OPENSELL_APPS_ALLOW_LOCAL=1` lets apps on this machine use `http://localhost`.
- **Grant store**: Open Sell's Kysely database (`mcp_app_installs`, `mcp_app_calls`, `mcp_app_islands`), so it moves to D1 with the rest.

## Open questions

- Is a signed public registry wanted, or install-by-URL only (with "unverified" warnings) for now?
- Should `site:write` and `products:write` proposals always need the merchant's approval, or only when the assistant isn't the caller?
- Island refresh: is republishing hourly acceptable for things like review counts, or do some apps need per-request content (which would mean the Worker calling apps)?
- Where should the grant store live once Open Sell is hosted (D1 alongside custom data)?
