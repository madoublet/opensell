# Deploy targets

A **deploy target** is a place Open Sell can publish a store's website to: the merchant's own Cloudflare account, AWS account, and so on. Targets are modules. Each one is a single object in `packages/deploy` (`@opensell/deploy`), plus a small adapter that runs on that host. The rest of Open Sell doesn't know which target a store uses.

| Target | Pages | API (`/api/*`) | Site data | Secrets |
|---|---|---|---|---|
| `cloudflare` | Workers static assets | Worker (`cloudflare/worker.ts`) | D1 (`cloudflare/d1.ts`) | Worker secrets |
| `aws` | S3 (private) behind CloudFront | Lambda function URL as a second CloudFront origin (`aws/lambda.ts`) | DynamoDB, one table (`aws/dynamo.ts`) | Lambda environment (encrypted at rest) |

## How publishing fits together

```
Storefront.publish()                         apps/harness/src/lib/storefront.ts
  └─ buildSite() → files                     packages/site (static HTML, CSS, JS, JSON)
  └─ Publisher.publish()                     apps/harness/src/lib/publish.ts
       ├─ first time: target.setup()         create the durable resources (database, bucket, …)
       ├─ write the build to .opensell/deploy/public
       ├─ target.deploy()                    upload files + backend; returns the site's URL
       ├─ target.setSecrets()                only secrets that are new or changed
       └─ Stripe webhook, fingerprint        shared by every target
```

`Publisher` owns everything shared between targets:

- choosing the target (the site's existing target, else the merchant's pick in the Website tab, `OPENSELL_DEPLOY`, or the first target with credentials);
- the site's name;
- the admin secret (`OPENSELL_SECRET`);
- writing the build to disk;
- deciding which secrets to push (hashes in `publish.json`);
- the Stripe webhook;
- the publish fingerprint that auto-publish compares against.

A target only does what's specific to its host.

## The live site's backend

Every target runs the **same backend code**: `handleSite()` in `packages/site/src/backend.ts` (import it from `@opensell/site/backend`, never from `@opensell/site`, which pulls in Node-only build code). It covers two things:

- **The storefront API** (`api.ts`): checkout, live stock, forms, events, the Stripe webhook, order lookup and the shopping assistant.
- **The admin protocol** (`POST /api/opensell/admin`, `x-opensell-secret`): `ping`, `get`/`set` settings, `submissions` (60-second claims) and `ack`, `stats`, and the assistant log. `SiteSync`, `RemoteSiteConfig` and the dashboards use it, so it must behave the same everywhere.

An adapter gives `handleSite` a `SiteHost`:

```ts
interface SiteHost {
  data: SiteData;                          // the host's storage (below)
  secrets: SiteSecrets;                    // STRIPE_SECRET_KEY, OPENSELL_SECRET, … from the host's secret store
  options: SiteOptions;                    // publishedOptions(): baked in at publish with esbuild `define`
  readFile(path: string): Promise<string | null>; // one of the site's published files, for the shopping assistant
  allow?(kind: LimitKind, key: string): Promise<boolean>; // rate limits (RATE_LIMITS), keyed by visitor IP
}
```

`SiteData` is the site's small store: settings, queued form submissions, daily counters, daily visitors and the assistant's log (see the interface for exact semantics). Requirements that are easy to miss:

- **`claimSubmissions` must be atomic per submission.** Two collectors must never get the same one. D1 uses one `UPDATE … WHERE claim IS NULL OR claimed_at < ?`; DynamoDB uses a conditional update per item.
- **`addStats` adds** to existing counters; **`addVisitor` counts a hash once per day.**
- **`prune`** may be a no-op if the store expires items itself (DynamoDB TTL).
- **`stats(since)`** returns `{ rows: [{ day, kind, key, count }], visitors: [{ day, count }] }`.

`packages/deploy/src/backend.test.ts` runs one contract test against every `SiteData`, through `handleSite`. **Add your implementation to its `describe.each`.** That's the quickest way to know the dashboards, forms and assistant log will work.

The adapter also has to pass through, as Web `Request` headers:

- **`cf-connecting-ip`** (the visitor's IP), for rate limits and visitor counts;
- **`cf-ipcountry`**, for the country stats.

Use those names even off Cloudflare; the Lambda adapter maps them from CloudFront's headers. The request URL must be the **public site's** origin, because the cross-site checks compare it with `Origin`.

## The DeployTarget interface

```ts
interface DeployTarget {
  id: string;            // stored in publish.json; never change it once released
  label: string;         // "Amazon Web Services"
  description: string;   // one line for the merchant
  settings: DeploySetting[]; // the .env settings it reads; shown in Settings → Keys automatically
  ready(env): { ok: boolean; reason?: string };
  verify(env): Promise<{ ok: boolean; message: string }>;  // do the credentials work? (one cheap API call)
  setup(ctx, name): Promise<Record<string, unknown>>;   // → resources
  deploy(ctx, target, bundle): Promise<{ url: string; resources?: Record<string, unknown> }>;
  setSecrets(ctx, target, secrets: Record<string, string>): Promise<void>;
}
```

### `ready(env)`

`ready` checks credentials only, with no network calls. It runs on every status poll. `reason` is shown in the Website tab, so write it for a merchant ("Add your … in Settings → Keys").

### `settings` and `verify(env)`

`settings` lists the `.env` keys the target reads: `key`, `label`, `secret`, `help` (where to find it), `placeholder`, and an optional `pattern` with `patternHint`. Open Sell's Settings → Keys (and the first-run screen) shows them under Hosting automatically, so a merchant can paste them in. Secrets are written to `.env` and never shown again.

`verify` makes one cheap, read-only API call with those credentials and says, in a sentence, whether they work. It runs when the merchant saves them or presses "Check connection".

### `setup(ctx, name)`

`setup` runs on the first publish. It creates the durable resources the first deploy needs, such as the database, the bucket or IAM roles, and returns their ids as `resources`.

It must be **safe to run again**: find resources by name and adopt them, because a first publish can stop halfway.

### `deploy(ctx, target, bundle)`

`deploy` runs on every publish:

- `bundle.publicDir` is the static site, laid out by URL path (`/about` → `about/index.html`, plus `404.html`).
- `bundle.headers` holds the response header rules (`siteHeaders()`: CSP, HSTS, cache rules).
- `bundle.options` holds the backend's settings.

What `deploy` has to do:

- Serve `/about` and `/about/` from `about/index.html`, and serve a missing page as `404.html` with status 404.
- Send `/api/*` to the backend unchanged, without caching it.
- Apply the header rules to the pages.
- Bundle your adapter with `bundle()` from `common.ts`. It applies `siteDefines(options)`, so `publishedOptions()` sees them.
- Upload only what changed, if the host makes that possible. Auto-publish can run every few minutes.
- Return the site's public `url`, plus updated `resources` if it created anything, such as a CDN.

### `setSecrets(ctx, target, secrets)`

`setSecrets` adds or replaces secrets on the live site and **leaves the others alone**. It can be called before or after `deploy` within one publish, but always after the first deploy.

### `ctx`

- `ctx.env` is Open Sell's `.env`. Read credentials from here, not from `process.env`.
- `ctx.workDir` (`.opensell/deploy/<id>`) is yours, for bundles and scratch files.
- `ctx.log("Creating the database…")` shows progress in the Website tab.

### `resources` must stay non-secret

GitHub sync copies `{ provider, name, resources, url }` to the store's repository, so another computer can publish to the same site. Never put a secret in `resources`.

If the backend needs a secret of its own, either derive it from `target.secret` (as AWS does with its CloudFront origin secret) or push it with `setSecrets`. When a second computer pulls, `Publisher` gives it a new `target.secret` and pushes the secrets again on its first publish, so derived secrets follow automatically.

## Adding a target, step by step

1. **Create `packages/deploy/src/<id>/`** with the following:
   - **The backend adapter.** It serves the request, calls `handleSite()` with your `SiteData`, and falls back to static files if your host routes everything through code.
   - **The `SiteData` implementation**, unless an existing one fits. Postgres or Turso could reuse the D1 SQL almost unchanged.
   - **`target.ts`**, which exports the `DeployTarget`. Take clients through a factory, as `createAws(makeClients)` does, so tests can pass fakes.
2. **Register it** in `DEPLOY_TARGETS` (`packages/deploy/src/index.ts`).
3. **Test it:**
   - add your `SiteData` to the contract test;
   - write a deploy test with fake clients (see `aws/aws.test.ts`), covering the first publish, a republish with nothing changed (no writes), a changed file, a removed file, and a handover to a new `target.secret`;
   - bundle the adapter once in a test to prove it builds for its runtime (see `cloudflare/cloudflare.test.ts`).
4. **Document the credentials** in `.env.example` and `docs/setup.md` (step 4), with the minimum permissions. Settings → Keys picks them up from `settings`.
5. **Do a real publish** to a test account and check, on the live URL:
   - pages, `/about` and `/about/`;
   - a missing page (404 page, status 404);
   - security headers on pages;
   - `POST /api/orders/lookup` from the site (a JSON 404 "couldn't find an order", not an HTML page);
   - a form submission arriving in Open Sell;
   - the Home dashboard's visitor counts.

Dependencies go in `packages/deploy/package.json`. Mark the host's own SDKs as `external` in the bundle when the runtime provides them, as the Lambda bundle does with the AWS SDK.

## AWS specifics

- **Region.** Resources are created in `AWS_REGION`. A site stays in its region, and Open Sell refuses to publish it from a computer set to another region.
- **Names.** Everything is named after the site (`<name>`; the bucket is `<name>-<account id>`), so a stopped first publish resumes. CloudFront resources are `opensell-<name>`. The distribution is found by its comment `Open Sell: <name>`.
- **CloudFront is the only way in.** The function URL is public, but the Lambda answers only requests carrying `x-opensell-origin` = `sha256(OPENSELL_SECRET + ":cloudfront-origin")`, which CloudFront adds.
- **Missing pages.** A missing page is a 403 from the private bucket, which CloudFront turns into `/404.html` with status 404. That rule applies to the API too, so the backend never returns 403 to the store's own pages; it only returns 403 for refused cross-site requests.
- **What the API receives.** A custom origin request policy forwards the headers the API reads, plus `CloudFront-Viewer-Address`/`-Country`, and all query strings. The Host header stays the function URL's own.
- **Caching.** Pages are cached with `max-age=0, must-revalidate`, so no invalidation is needed. `/assets/*` is cached forever, and `/media/*` for 30 days (their names change when their content does).
- **Streaming.** The function streams (`RESPONSE_STREAM`), so the shopping assistant's reply arrives as it's written.
- **The first publish.** A new CloudFront distribution takes a few minutes to start answering at its `*.cloudfront.net` address.
