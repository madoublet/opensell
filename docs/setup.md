# Setting up Open Sell

Open Sell runs on your computer and manages a store website that can live on your computer (for trying things out) or on Cloudflare (live, for customers). Stripe holds your products, prices and orders in both cases.

This guide covers everything from a fresh checkout to a live store.

> **Status:** the Cloudflare steps below were done by hand for the first store (`opensell-store.matt-afe.workers.dev`), which Open Sell now manages live. A one-click **Go live** and **Deploy** flow in Open Sell will automate them; until then, follow them as written.

## 1. What you need

| | Why | Cost |
|---|---|---|
| A Mac or Linux machine with **Node 24** and **pnpm 12** | Runs Open Sell | Free |
| A **Stripe** account | Products, prices, checkout, orders | Stripe's fees per sale |
| An **OpenRouter** key (or Anthropic key) | The assistant, Builder and Designer agents | Pay per use; a busy day of building is about $1 |
| A **Cloudflare** account on **Workers Paid** | Hosting the live store | $5/month covers a typical small store |

## 2. Install and configure

```sh
nvm use               # Node 24 (see .nvmrc)
pnpm install
cp .env.example .env
```

Fill in `.env`:

- **`STORE_NAME`**: your store's name (you can change it later in Settings).
- **`STRIPE_SECRET_KEY`**: from Stripe → Developers → API keys. Start with the **test** key (`sk_test_…`); switch to the live key when you're ready to take real payments.
- **AI**: either `AI_PROVIDER=openrouter` with `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`, or `AI_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`. The Builder and Designer agents need an OpenRouter key; set `BUILDER_MODEL` / `IMAGE_MODEL` to `off` to disable them.
- **Cloudflare** (for going live; see step 4): `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Put keys straight into `.env` rather than pasting them into chats or tickets. `.env` is ignored by git.

## 3. Run it locally

```sh
pnpm dev              # Open Sell at http://localhost:4400
```

On first run, Open Sell creates a local store website in `sites/default` (about a minute) and runs it at http://localhost:4321. Talk to the assistant on the left to add products, edit pages, change the theme, and so on.

Useful commands: `pnpm --filter @opensell/harness exec astro dev logs` (or `status`, `stop`), `pnpm test`, `pnpm typecheck`.

## 4. Go live on Cloudflare

Each merchant deploys into **their own Cloudflare account**.

### 4a. Prepare your Cloudflare account (once)

1. **Workers Paid:** Workers & Pages → Plans. ($5/month. The free plan's CPU limit is too tight for the CMS.)
2. **R2:** open R2 once and enable it (Cloudflare asks for a payment method even within the free allowance).
3. **workers.dev subdomain:** Workers & Pages asks you to pick one the first time. Your store's first address is `<name>.<subdomain>.workers.dev`.
4. **API token:** My Profile → API Tokens → Create Token → **Custom token**:
   - **Permissions** (all *Account*): Workers Scripts **Edit**, D1 **Edit**, Workers R2 Storage **Edit**, Workers KV Storage **Edit**, Account Settings **Read**.
   - **Account Resources:** *Include → your account* (not "All accounts").
   - No zone permissions are needed until you add a custom domain.
   - Name it "Open Sell"; an expiry (say a year) is good practice.
5. Copy the token (shown once) and your **Account ID** (Workers & Pages sidebar) into `.env` as `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

### 4b. Create and deploy the site

The live site is a separate EmDash project in `sites/cloud`, made from EmDash's Cloudflare template (D1 database, R2 media, Workers).

```sh
cd sites
npm create --yes emdash@1.8.0 cloud -- --template marketing --platform cloudflare --pm npm --install --yes
```

Install the Open Sell storefront kit into it (cart, product blocks, forms, theming) with `installKit()` from `apps/harness/src/lib/kit.ts`, and replace `src/styles/theme.css` with the overrides stub (`THEME_OVERRIDES_STUB` in `themes.ts`).

Edit `sites/cloud/cloudflare.config.ts`:

- `worker.name`, the D1 `name`, the R2 `name` and the Durable Object `worker`: your store's names (e.g. `opensell-store`, `opensell-store-media`).
- `limits: { cpuMs: 300000 }`: needed for content imports.
- In `env`, add:
  ```ts
  EMDASH_SITE_URL: bindings.text("https://<name>.<subdomain>.workers.dev"), // passkeys are tied to this address
  OPENSELL_FRAME_ANCESTORS: bindings.text("http://localhost:4400 http://127.0.0.1:4400"), // lets Open Sell preview the site
  STRIPE_SECRET_KEY: bindings.secret(),
  OPENSELL_SECRET: bindings.secret(),
  ```

Then build and deploy. **Build after every config change**: the deploy uses the built output, not the config file.

```sh
cd sites/cloud
npm run build
# CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be in the environment
npx cf deploy --prebuilt --secrets-file <file>   # first deploy: secrets must come with it
```

The secrets file holds `STRIPE_SECRET_KEY=…` and `OPENSELL_SECRET=…` (a random 64-character hex string). Delete it afterwards. Open Sell keeps the site URL, `OPENSELL_SECRET` and its API token in `sites/cloud/.opensell/cloud.json` (private to your user; never commit it).

The first deploy creates the Worker, D1 database, R2 bucket and a KV namespace for sessions. A new workers.dev address can take a minute to start answering.

### 4c. Create your admin account (right away)

Open `https://<your site>/_emdash/admin/setup` **immediately after the first deploy**: until setup is finished, the first person to complete it becomes the admin.

- Site title: your store name.
- Leave sample content **off**; Open Sell adds its own store pages.
- Enter your email and name, then create a **passkey**.

### 4d. Connect Open Sell to the live site

Open Sell signs in with EmDash's device login, the same way you'd sign a TV into an account:

1. Open Sell requests a code (`POST /_emdash/api/oauth/device/code` with scope `admin`).
2. You open `https://<your site>/_emdash/admin/device` and enter the code.
3. Open Sell exchanges the approval for a short-lived login, creates a permanent **"Open Sell"** API token, and saves it to `sites/cloud/.opensell/cloud.json`.

You can see or revoke that token in the site's admin under API tokens.

### 4e. Fill the live site

When `sites/cloud/.opensell/cloud.json` has the URL, secret and token, Open Sell manages the **live site** instead of a local one (set `OPENSELL_SITE=local` in `.env` to go back to the local site). On first connect it registers Open Sell's page blocks, publishes the themes, sets the Minimal theme and adds the store pages, keeping the title and tagline you chose during setup.

From then on, everything you or the assistant change (pages, theme, brand colours, custom CSS, cart, forms) is **live immediately**, with no deploy.

Product photos must be uploaded to the live site's media so Stripe Checkout and shoppers get public image URLs. Photos uploaded while working locally point at `localhost`, which only works on your machine.

### 4f. Redeploying

A redeploy is only needed when the site's **code** changes, which mainly means a newer Open Sell storefront kit:

1. Sync the kit into `sites/cloud` with `installKit()` (`apps/harness/src/lib/kit.ts`).
2. Run `npm run build`.
3. Run `npx cf deploy --prebuilt`. Secrets are kept between deploys.

Cloudflare keeps earlier versions, so a bad deploy can be rolled back from the Worker's Deployments tab. A new version can take a few seconds to reach every visitor.

## 5. Where things live

| What | Where |
|---|---|
| Products, prices, orders | Stripe |
| Pages, menus, media | EmDash (local: `sites/default`; live: D1 + R2) |
| Theme, brand colours, custom CSS, cart, forms | The site's own database (`opensell_config`), so changes are live instantly |
| Form submissions | Queued in the site, collected by Open Sell every 15 seconds into your custom data |
| Custom data, chats, AI spend, history | `opensell.db` next to Open Sell |
| Secrets | `.env` (Open Sell), Worker secrets (live site), `sites/*/.opensell/*.json` (site links) |

## 6. Costs at a glance

- **Cloudflare:** Workers Paid $5/month includes 10M requests, 30M CPU-ms, D1 (25B row reads, 50M writes, 5 GB) and R2 (10 GB free, no egress fees). A small store stays within that.
- **AI:** pay per use through OpenRouter; Open Sell shows spend under the chat box.
- **Stripe:** standard processing fees per sale.
- **Domain (optional):** about $10–15 a year.

## Troubleshooting

- **Deploy says "Authentication error" while provisioning:** the token is missing a permission (KV is the usual one). Edit the token; its value doesn't change.
- **Deploy uses the wrong names (e.g. `my-marketing-site`):** you changed `cloudflare.config.ts` without rebuilding. Run `npm run build` again.
- **"required secrets have not been set":** first deploys need `--secrets-file`; later, use `npx cf workers secrets update <NAME> --worker <name> --type secret_text` with the value on stdin.
- **404 right after the first deploy:** wait a minute for the workers.dev route.
- **Product photos broken after rebuilding a site:** Stripe still points at the old site's media; copy the files from the backup's `uploads/` (local) or re-upload them.
