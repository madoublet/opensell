# Setting up Open Sell

Open Sell runs on your computer and builds your store's website: fast static pages plus one small function for checkout, forms and stock. You preview it inside Open Sell and publish it to your own **Cloudflare** or **Amazon Web Services** account with one click (more hosts can be added: see [deploy-targets.md](deploy-targets.md)). Your payment provider, **Stripe**, **Square** or **Shopify**, holds your products, prices, customers and orders.

This guide covers everything from a fresh checkout to a live store.

## 1. What you need

| | Why | Cost |
|---|---|---|
| A Mac or Linux machine with **Node 24** and **pnpm 12** | Runs Open Sell | Free |
| A **Stripe**, **Square** or **Shopify** account | Products, prices, checkout, orders | The provider's fees per sale |
| An **OpenRouter** key (or Anthropic key) | The assistant, Builder and Designer agents | Pay per use; a busy day of building is about $1 |
| A **Cloudflare** or **AWS** account | Hosting the live store | Cloudflare's free plan works for a small store; AWS is pay per use (usually a few dollars a month or less) |

## 2. Install and configure

```sh
nvm use               # Node 24 (see .nvmrc)
pnpm install
pnpm dev              # Open Sell at http://localhost:4400
```

The first time, Open Sell opens a **Welcome** screen where you paste your keys: an AI key to start building, your Stripe key for products and checkout, and (whenever you're ready to go live) your Cloudflare or AWS credentials. Each one is checked as you save it and works straight away, no restart. They're kept in Open Sell's `.env` file on this computer, and you can change them any time in **Settings → Keys**.

Prefer files? Copy `.env.example` to `.env` and fill it in instead (developer settings such as `OPENSELL_SITE_DIR` and `OPENSELL_DB` live only there). The settings are:

- **`STORE_NAME`**: your store's name (you can change it later in Settings).
- **Payments**: `COMMERCE_PROVIDER` is `stripe` (the default), `square` or `shopify`; a store uses one.
  - **Stripe:** `STRIPE_SECRET_KEY` from Stripe → Developers → API keys. Start with the **test** key (`sk_test_…`); switch to the live key when you're ready to take real payments.
  - **Square:** `SQUARE_ACCESS_TOKEN` from developer.squareup.com → your application → Credentials. Start with the **Sandbox** token; for real payments use the Production token and set `SQUARE_ENVIRONMENT=production`. `SQUARE_LOCATION_ID` picks the location you sell from (the first active one otherwise). With Square, checkout is a Square payment link, stock is Square's inventory, and Open Sell's orders are the ones your website took (not in-person sales). Square's checkout has no discount-code box and can't sell subscriptions, so Open Sell hides those; product features share one field of 255 characters.
  - **Shopify** (headless: Shopify keeps products, stock, orders, customers and discount codes, and shoppers pay on Shopify's checkout; your website stays Open Sell's): `SHOPIFY_STORE` is your `your-store.myshopify.com` address. Shopify no longer lets you make apps in the store's admin, so make one in the **Dev Dashboard** (dev.shopify.com → Apps → Create app) in the same organization as the store, give its version these scopes, release it and install it on the store: `read_products write_products read_inventory write_inventory read_locations read_orders write_orders read_merchant_managed_fulfillment_orders write_merchant_managed_fulfillment_orders read_customers write_customers read_discounts write_discounts read_publications write_publications unauthenticated_read_product_listings unauthenticated_write_checkouts unauthenticated_read_checkouts`. Then paste its **Client ID** (`SHOPIFY_CLIENT_ID`) and **Secret** (`SHOPIFY_CLIENT_SECRET`); Open Sell exchanges them for a token that lasts a day and renews it (Settings → Keys checks the scopes). If you already have an app made in the admin, its `shpat_…` token (`SHOPIFY_ACCESS_TOKEN`) works instead. New products go on every sales channel; the checkout needs them on the app's or the Headless channel. Checkout ends on Shopify's order page (Shopify emails the receipt), so the website empties the shopper's cart once the order shows up, and "find your order" takes Shopify's order number (#1001). Marking an order shipped creates a Shopify fulfillment, which sends Shopify's shipping email. No subscriptions (they need a Shopify subscriptions app); discount codes can't be limited to first orders from Open Sell. Orders older than 60 days need the `read_all_orders` scope.
- **AI**: either `AI_PROVIDER=openrouter` with `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`, or `AI_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`. The Builder and Designer agents need an OpenRouter key; set `BUILDER_MODEL` / `IMAGE_MODEL` to `off` to disable them.
- **Hosting** (for going live; see step 4): `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, or `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (or `AWS_PROFILE`) and `AWS_REGION`.

Put keys into Settings → Keys or `.env`, never into chats or tickets. `.env` is ignored by git, and Open Sell never shows a saved key again (only its last four characters).

## 3. Run it locally

```sh
pnpm dev              # Open Sell at http://localhost:4400
```

On first run, Open Sell creates a starter website in `sites/store` (Home, About, Shipping & returns, Contact). Talk to the assistant on the left to add products, edit pages, change the theme, and so on. The **Website** tab shows the site exactly as it will be published (it's served by Open Sell at http://localhost:4400/site, and checkout and forms work there for real).

Useful commands: `pnpm --filter @opensell/harness exec astro dev logs` (or `status`, `stop`), `pnpm test`, `pnpm typecheck`.

## 3a. Edit the website's files (Code)

**Code** in the menu opens the website's files in the editor from VS Code (Monaco): `site.json`, each page's JSON, and each custom section's HTML as its own file. JSON is checked against the site's schema as you type (with suggestions), and saving checks it again, so a broken file is never saved. Every save is a History checkpoint and republishes the live site. If the assistant changed a file while you had it open, Open Sell won't save over its change and offers the latest version instead.

Prefer your own editor? The same files are in `sites/store/`; Open Sell picks up changes, but nothing checks them until the next build, so the Code view is the safer way.

## 4. Go live

Each merchant publishes to **their own cloud account**: Cloudflare (4a) or Amazon Web Services (4b). Set up one, then publish (4c). If both are set up, the Website tab lets you pick before the first publish; a site stays where it was first published.

### 4a. Cloudflare (once)

1. **workers.dev subdomain:** Workers & Pages asks you to pick one the first time. Your store's address is `<name>.<subdomain>.workers.dev` until you add a domain.
2. **API token:** My Profile → API Tokens → Create Token → **Custom token**:
   - **Permissions** (all *Account*): Workers Scripts **Edit**, D1 **Edit**, Account Settings **Read**.
   - **Account Resources:** *Include → your account* (not "All accounts").
   - No zone permissions are needed until you add a custom domain.
   - Name it "Open Sell"; an expiry (say a year) is good practice.
3. Paste the token (shown once) and your **Account ID** (Workers & Pages sidebar) into **Settings → Keys → Hosting** (or `.env` as `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`).

### 4b. Amazon Web Services (once)

The site is served by CloudFront from a private S3 bucket, with one Lambda function for checkout, forms and stock, and a DynamoDB table for form submissions and visit counts.

1. **A user for Open Sell:** IAM → Users → Create user ("opensell"), no console access. Attach a policy with the permissions below (IAM → Policies → Create policy → JSON), then create an **access key** for it (use case: "Application running outside AWS").
2. Paste the access key and secret into **Settings → Keys → Hosting** (or set `AWS_PROFILE` to a profile in `~/.aws`), and pick a region (for example `us-east-1`). In `.env` they're `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_PROFILE` and `AWS_REGION`.

The permissions Open Sell needs (it only touches resources named after your store, but IAM can't predict those names, so this policy is account-wide):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["sts:GetCallerIdentity"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["s3:CreateBucket", "s3:ListBucket", "s3:PutBucketPublicAccessBlock", "s3:PutBucketPolicy", "s3:PutObject", "s3:DeleteObject"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["dynamodb:CreateTable", "dynamodb:DescribeTable", "dynamodb:UpdateTimeToLive"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["iam:CreateRole", "iam:GetRole", "iam:AttachRolePolicy", "iam:PutRolePolicy", "iam:PassRole"], "Resource": "arn:aws:iam::*:role/*-lambda" },
    { "Effect": "Allow", "Action": ["lambda:CreateFunction", "lambda:GetFunction", "lambda:UpdateFunctionCode", "lambda:UpdateFunctionConfiguration", "lambda:CreateFunctionUrlConfig", "lambda:GetFunctionUrlConfig", "lambda:AddPermission"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["cloudfront:ListDistributions", "cloudfront:CreateDistribution", "cloudfront:GetDistributionConfig", "cloudfront:UpdateDistribution", "cloudfront:ListOriginAccessControls", "cloudfront:CreateOriginAccessControl", "cloudfront:DescribeFunction", "cloudfront:CreateFunction", "cloudfront:PublishFunction", "cloudfront:ListResponseHeadersPolicies", "cloudfront:CreateResponseHeadersPolicy", "cloudfront:GetResponseHeadersPolicyConfig", "cloudfront:UpdateResponseHeadersPolicy", "cloudfront:ListOriginRequestPolicies", "cloudfront:CreateOriginRequestPolicy"], "Resource": "*" }
  ]
}
```

### 4c. Publish

Open **Website** and press **Publish** (if both hosts are set up, choose one with **To** first). The first time, Open Sell:

1. names the site after your store (`<store-name>-store`; set `OPENSELL_WORKER_NAME` in `.env` to choose another);
2. creates its storage: a D1 database on Cloudflare, or an S3 bucket, a DynamoDB table and the function's role on AWS;
3. generates the site's admin secret and keeps it in `sites/store/.opensell/publish.json` (private to your user; never commit it);
4. builds the site, deploys it with its function (and, on AWS, a CloudFront distribution), and gives the function your Stripe, Square or Shopify key and the secret;
5. with Stripe, registers a webhook so stock goes down the moment an order completes (Square and Shopify count stock down themselves).

It takes a few seconds on Cloudflare, a minute or two on AWS. After that, **the live site stays current by itself**: whenever the assistant, Settings, the Code editor, a product edit or an undo changes something, Open Sell republishes a few seconds later, and only if the site actually changed. The Website tab shows when it last published; **Publish** is there if you want to push straight away.

A brand-new address can take a while to start answering: about a minute for workers.dev, and up to 15 minutes for a new CloudFront distribution. Cloudflare keeps earlier versions, so a bad publish can be rolled back from the Worker's Deployments tab; on either host, History in Open Sell can undo the change and republish.

## 5. Where things live

| What | Where |
|---|---|
| Products, prices, stock, customers, orders | Stripe, Square or Shopify |
| Pages, settings, theme, navigation, images | `sites/store/` (`site.json`, `pages/*.json`, `media/`): plain files, easy to back up |
| The live site | Your Cloudflare account (static files plus a Worker, with a D1 database) or AWS account (S3 + CloudFront, a Lambda function, a DynamoDB table) |
| Form submissions | Queued in the site's database (D1 or DynamoDB), collected by Open Sell every 15 seconds into your custom data |
| Visit counts | The site's database, read by the Home dashboard |
| Custom data, chats, AI spend, history | `opensell.db` next to Open Sell |
| Secrets | `.env` (Open Sell), the function's secrets (Worker secrets, or the Lambda's encrypted environment), `sites/store/.opensell/publish.json` |

## 5a. Work from another computer (GitHub)

In **Settings → GitHub**, create a private repository (needs the GitHub CLI signed in: `gh auth login`) or connect an existing one, then **Push**. On the other computer:

1. Set up Open Sell as above, with its own `.env`.
2. Open **Settings → GitHub** and connect the same repository.
3. Click **Pull**.

The website, custom data definitions, forms, shared settings and where the site publishes (Cloudflare or AWS) come across; the second computer needs its own credentials for that host. Secrets and customer records don't. If apps were installed, Open Sell lists them to reinstall. When the second computer publishes, it takes over the live site's admin connection.

## 6. Security and AI readiness

Out of the box, every published site:

- **Is readable by AI assistants and search engines:** schema.org structured data on every page (products with prices, variants and stock), a sitemap, `/llms.txt` and `/llms-full.txt` (the store as text for AI assistants), `/agents.md` (how AI shopping agents should help people buy) and `/products.json` (the catalogue). Settings → Store → **Search and AI** can ask AI crawlers to stay away; search engines are always allowed.
- **Refuses cross-site requests:** checkout, forms and events only accept requests from the store's own pages (CSRF protection); forms have a hidden spam trap; the host rate-limits forms (5 a minute) and checkouts (20 a minute) per visitor.
- **Sends strict security headers:** a Content-Security-Policy that only runs the site's own script, HSTS, no framing, and more. Payments only ever happen on Stripe Checkout.

Open Sell itself runs without a login on your machine, so it only answers to `localhost` and refuses changes that don't come from its own pages. Don't expose port 4400 to a network; if you put it behind a proxy, list the host in `OPENSELL_HOSTS`.

## 7. Costs at a glance

- **Cloudflare:** static pages and images are free to serve. The Worker only runs for checkout, forms, stock and visit counts; the free plan's 100,000 requests a day covers a small store, and Workers Paid ($5/month) raises that to 10 million a month plus D1 storage.
- **AWS:** pay per use. S3, CloudFront, Lambda and DynamoDB all have free tiers; beyond them, a small store typically costs well under $5 a month (CloudFront data transfer is most of it).
- **AI:** pay per use through OpenRouter; Open Sell shows spend under the chat box.
- **Stripe, Square or Shopify:** standard processing fees per sale (Shopify also charges its plan).
- **Domain (optional):** about $10–15 a year.

## Troubleshooting

- **"Publishing failed: Authentication error":** the token is missing a permission (Workers Scripts, D1 or Account Settings). Edit the token; its value doesn't change.
- **404 right after the first publish:** wait a minute for the new workers.dev address (up to 15 minutes for a new CloudFront distribution).
- **AWS "AccessDenied" while publishing:** the user is missing a permission from the policy in step 4b; the message names it. Publishing again picks up where it stopped.
- **AWS "This site lives in …":** set `AWS_REGION` to the region the site was first published in.
- **Product photos missing at checkout:** photos are served by the live site (Square and Shopify copy them from there), so publish before adding them to products.
- **Form sign-ups not arriving:** Open Sell collects them while it's running; they wait safely in the site until then.
