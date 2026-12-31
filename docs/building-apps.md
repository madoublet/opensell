# Building an Open Sell app

An Open Sell app is an MCP server you host, plus a manifest that says what it does. Open Sell calls your server; your server never calls the store. The design and security model are in `docs/apps.md`. A complete working example is in `examples/reviews-app/server.ts`.

## 1. Serve MCP over Streamable HTTP

Use any MCP SDK. Every app must implement two tools besides its own:

- `opensell_install({ installId, siteId, publicKey, scopes })`: store the install. The request's assertion is signed by `publicKey`, which proves Open Sell holds the key; verify it before saving.
- `opensell_uninstall({ installId })`: delete what you hold for that install.

`initialize` and `tools/list` are called without credentials when a merchant reviews your app, so they must work unauthenticated.

## 2. Verify every call

Each request carries `Authorization: Bearer <JWT>`, signed with EdDSA (Ed25519) by the install's key. Check:

- the signature, with the public key from `opensell_install`;
- `iss` = `opensell:install:<installId>`;
- `aud` = your `mcp.url`;
- `exp` hasn't passed (tokens last 60 seconds);
- the `jti` hasn't been used before;
- `tool` is the tool being called (`null` for session requests).

`sub` is a pairwise site id: stable per store and app, and meaningless anywhere else.

## 3. Write the manifest

See the example in `docs/apps.md`. Rules Open Sell enforces:

- **Every tool is declared.** For each tool, `inputSchemaHash` is `sha256-<hex>` of the canonical JSON (keys sorted at every level) of the `inputSchema` your server lists. Its `description` must match your server's exactly.
- **Scopes.** Each tool's `scopes` and `context` must be listed in the top-level `scopes`, and each scope needs a reason the merchant will read. Write scopes and `oauth` aren't available yet.
- **Destructive tools.** Mark tools that act on the world `destructive: true`. The merchant approves each such call.
- **Context.** Store data you need arrives in `params._meta["dev.opensell/context"]`, keyed by the names in `context`.

## 4. Islands (storefront content)

Declare an island with a render tool. Open Sell calls the render tool at publish with `{ slot, product? }`. The tool returns `structuredContent` (or JSON text) in one of two formats:

- `{ format: "blocks", blocks: [...] }`. Block types: `heading`, `text`, `rating`, `list`, `image`, `button`, `table`. The schema is `IslandContentSchema` in `packages/site/src/islands.ts`.
- `{ format: "html", html }`. The HTML is sanitized, and styles, scripts and handlers are removed.

Open Sell draws the content in the store's theme and copies images into the site.

## 5. Screens (admin UI)

Give a tool `_meta.ui.resourceUri: "ui://…"`. Serve that resource with mimeType `text/html;profile=mcp-app`, following the MCP Apps spec (2026-01-26):

1. Send `ui/initialize`.
2. Send `ui/notifications/initialized`.
3. Receive `ui/notifications/tool-input` and `ui/notifications/tool-result`.
4. Call your own tools with `tools/call`.

Tools only your screen should call get `_meta.ui.visibility: ["app"]`. The frame has no network access unless you declare domains in the resource's `_meta.ui.csp`.

## 6. Test locally

Start Open Sell with `OPENSELL_APPS_ALLOW_LOCAL=1 pnpm dev`, run your server on localhost, and add `http://localhost:<port>/manifest.json` on the Apps page. Try it with the example:

```sh
node examples/reviews-app/server.ts   # port 4600
```
