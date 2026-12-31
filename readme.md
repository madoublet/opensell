# Open Sell

Build and run your online store by talking to it.

Open Sell is an open-source (MIT), local-first harness for e-commerce. It runs on your computer: you describe what you want to an AI assistant, and it builds the website, adds products, writes pages and runs the store with you. When you're ready, it publishes a fast static site to **your own** Cloudflare or AWS account. Your payment provider (Stripe, Square or Shopify) keeps your products, prices, customers and orders.

It's made for merchants who aren't developers. Developer controls (a code editor, JSON files, git sync, a plugin protocol) are there, but they stay out of the way.

## What it does

**Build by talking**
- An assistant sits beside every screen. Ask it to add products, write pages, change the theme or set up discounts, and watch it work: the screen it's changing opens and glows as it goes.
- A small agent team: the **Builder** takes big multi-step jobs, the **Designer** makes images and logos.
- Paste or drop screenshots and photos into the chat.
- Every change is a History checkpoint and can be undone (and redone).
- Bring any model: Anthropic (Claude), OpenRouter, or any OpenAI-compatible endpoint such as Ollama. The chat shows what each conversation and each day costs.

**The website**
- Static HTML and one Tailwind stylesheet, fast on any phone, with strict security headers and no inline scripts.
- 20 themes, light and dark, plus your own brand colours, fonts, logo and corner rounding.
- Pages made of typed sections (hero, products, features, FAQ, testimonials, gallery, forms and more), plus custom sections the assistant writes in Tailwind, always on theme.
- Product pages with variants (size, colour…), galleries, features, stock levels, reviews and a wishlist.
- Cart drawer, checkout, a thank-you page with a receipt, and "find your order" without customer accounts.
- Search, built in.
- Up to 11 languages, translated automatically (you can override any text), and checkout in the shopper's own currency.
- An optional shopping assistant on the site that answers questions about your products and orders.
- Ready for search engines and AI agents: JSON-LD, sitemaps, `llms.txt`, `agents.md` and `products.json` on every build.
- Analytics without a cookie banner: first-party page views, referrers, devices and funnel, with no cookies.

**Selling**
- **Stripe**, **Square** or **Shopify** (headless) as the payment provider, one per store. Open Sell doesn't copy your data; the provider is the system of record.
- Products, variants, inventory, orders and shipping, customers (combined by email, with marketing consent), discount codes and subscriptions, as far as each provider supports them. Screens hide what your provider can't do.
- A Home dashboard with sales, visitors and top products.

**Make it yours**
- **Custom data apps**: ask for a bookings calendar, a wholesale list or a lead tracker and the assistant builds it (tables, calendars, boards, forms, tiles). Website forms can save into them, and records can be shown on the site.
- **Apps**: third-party apps connect over MCP, with a consent screen, scopes, approvals for destructive actions, an audit log and a kill switch. They can add tools to the assistant, screens to the menu and islands to the website. See [docs/apps.md](docs/apps.md) and [docs/building-apps.md](docs/building-apps.md).
- **Code**: a built-in editor (Monaco) for the site's files, schema-checked as you type. Or open the repo in your own coding agent and change Open Sell itself.

**Own it**
- **Local first**: Open Sell and its data run on your machine. There's no Open Sell server or account.
- **Your own hosting**: publish to Cloudflare (Workers, static assets, D1) or AWS (S3 + CloudFront, Lambda, DynamoDB), set up with one click and republished automatically after changes. More hosts can be added: [docs/deploy-targets.md](docs/deploy-targets.md).
- **Work from another computer**: GitHub sync keeps the website and non-secret settings in a private repository.
- **Secure by default**: keys stay in a local `.env` (0600) and are never shown again; Open Sell only answers on localhost.

## Quick start

You need Node 24 and pnpm 12, a Stripe, Square or Shopify account, and an OpenRouter or Anthropic key.

```sh
nvm use          # Node 24 (see .nvmrc)
pnpm install
pnpm dev         # Open Sell at http://localhost:4400
```

The first time, a Welcome screen asks for your keys. Each is checked as you save it and works straight away; you can change them later in **Settings → Keys**, or edit `.env` (see `.env.example`).

Open Sell creates a starter website in `sites/store`. Talk to the assistant to build it out; the **Website** tab previews the site exactly as it will be published, with working checkout and forms. Add Cloudflare or AWS credentials when you're ready and press Publish.

The full guide, from a fresh checkout to a live store, is [docs/setup.md](docs/setup.md).

## How it's built

A pnpm monorepo in TypeScript.

| Package | What it is |
|---|---|
| `apps/harness` | Open Sell itself: Astro (Node) with one React island, shadcn/ui and Tailwind v4 |
| `packages/agent` | The provider-neutral agent: tools, model providers, the Builder and Designer |
| `packages/data` | The data layer: commerce providers (Stripe, Square, Shopify) and Open Sell's own database (Kysely on SQLite, portable to D1, libSQL and Postgres) |
| `packages/site` | The storefront: static site builder, themes, runtime script, and the portable backend for checkout, forms, stock and the shopping assistant |
| `packages/deploy` | Deploy targets: Cloudflare and AWS |
| `packages/mcp-apps` | The third-party app host: manifests, the MCP client, signing and the policy gate |
| `examples/reviews-app` | A sample third-party app |

Architecture notes for contributors (and coding agents) are in [CLAUDE.md](CLAUDE.md).

## Development

```sh
pnpm test                                   # vitest, all packages
pnpm vitest run packages/data/src/inbox/orders.test.ts   # one file
pnpm typecheck
pnpm build
pnpm --filter @opensell/harness exec astro dev logs      # or: status / stop
```

## Docs

- [Setting up Open Sell](docs/setup.md)
- [Themes](docs/themes.md)
- [Apps](docs/apps.md) and [building apps](docs/building-apps.md)
- [Adding a deploy target](docs/deploy-targets.md)
- [The original idea](docs/idea.md)

## License

[MIT](LICENSE)
