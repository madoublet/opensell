/**
 * A sample Open Sell app (see docs/apps.md and docs/building-apps.md): product reviews as an MCP
 * server. It shows every capability an app can have:
 *
 *   - tools the merchant's assistant can call (list_reviews, request_reviews: destructive)
 *   - a storefront island rendered at publish (render_reviews → typed blocks)
 *   - an admin screen as an MCP Apps UI resource (open_review_inbox → ui://reviews/inbox),
 *     with an app-only tool the screen calls (approve_review)
 *   - the install handshake (opensell_install / opensell_uninstall) and verifying Open Sell's
 *     signed assertion on every call
 *   - a signed manifest with a JWKS of the publisher's keys
 *
 * Run it: `node examples/reviews-app/server.ts` (port 4600), then in Open Sell set
 * OPENSELL_APPS_ALLOW_LOCAL=1 and add http://localhost:4600/manifest.json on the Apps page.
 * Reviews are kept in memory; a real app would use a database keyed by the install's site id.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify, type JsonWebKey } from "node:crypto";
import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema } from "@modelcontextprotocol/sdk/types.js";

interface Review {
  id: string;
  productId: string;
  author: string;
  rating: number;
  text: string;
  approved: boolean;
  createdAt: string;
}

interface InstallState {
  installId: string;
  siteId: string;
  publicKey: JsonWebKey;
  scopes: string[];
}

// ------------------------------------------------------------------ tools (exact JSON Schemas)

const TOOLS = [
  {
    name: "list_reviews",
    description: "Approved reviews for one product, newest first, with the average rating.",
    inputSchema: { type: "object", properties: { product_id: { type: "string", description: "The product's id (prod_…)" } }, required: ["product_id"], additionalProperties: false },
    scopes: ["products:read"],
  },
  {
    name: "request_reviews",
    description: "Email customers who agreed to marketing and bought recently, asking them to review what they bought.",
    inputSchema: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 90, description: "Orders from the last N days (default 30)" } }, additionalProperties: false },
    scopes: ["orders:read", "customers:contact"],
    destructive: true,
    context: ["orders.recent", "customers.opted_in"],
  },
  {
    name: "render_reviews",
    description: "Reviews for the storefront: the average rating and the latest approved reviews.",
    inputSchema: {
      type: "object",
      properties: {
        slot: { type: "string" },
        product: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, url: { type: "string" } }, required: ["url"] },
      },
      required: ["slot"],
      additionalProperties: false,
    },
    scopes: ["products:read"],
  },
  {
    name: "open_review_inbox",
    description: "Open the review inbox to approve new reviews.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    scopes: [],
    _meta: { ui: { resourceUri: "ui://reviews/inbox" } },
  },
  {
    name: "approve_review",
    description: "Approve or hide a review (used by the review inbox).",
    inputSchema: { type: "object", properties: { id: { type: "string" }, approved: { type: "boolean" } }, required: ["id", "approved"], additionalProperties: false },
    scopes: [],
    _meta: { ui: { visibility: ["app"] } },
  },
] as const;

const HANDSHAKE = [
  { name: "opensell_install", description: "Open Sell install handshake.", inputSchema: { type: "object", properties: { installId: { type: "string" }, siteId: { type: "string" }, publicKey: { type: "object" }, scopes: { type: "array", items: { type: "string" } } }, required: ["installId", "siteId", "publicKey"] } },
  { name: "opensell_uninstall", description: "Open Sell uninstall notice.", inputSchema: { type: "object", properties: { installId: { type: "string" } }, required: ["installId"] } },
];

// Same canonical JSON and hash as Open Sell (sorted keys), so the manifest's hashes match tools/list.
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}
const hash = (v: unknown) => `sha256-${createHash("sha256").update(canonical(v)).digest("hex")}`;
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

// ------------------------------------------------------------------ the inbox screen (MCP Apps view)

const INBOX_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root { color-scheme: light dark; --bg: var(--color-background-primary, #fff); --fg: var(--color-text-primary, #111); --muted: var(--color-text-secondary, #666); --line: var(--color-border-primary, #e5e5e5); }
  body { margin: 0; font: 14px/1.5 var(--font-sans, system-ui, sans-serif); background: var(--bg); color: var(--fg); }
  main { padding: 16px; } h1 { font-size: 16px; margin: 0 0 12px; }
  .row { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; padding: 12px 0; border-top: 1px solid var(--line); }
  .meta { color: var(--muted); font-size: 12px; } .stars { letter-spacing: 1px; }
  button { font: inherit; border: 1px solid var(--line); background: transparent; color: inherit; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
  .empty { color: var(--muted); }
</style></head>
<body><main><h1>Reviews waiting for you</h1><div id="list" class="empty">Loading…</div></main>
<script>
  let nextId = 1; const pending = new Map();
  const send = (msg) => window.parent.postMessage(msg, "*");
  const request = (method, params) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); send({ jsonrpc: "2.0", id, method, params }); });
  const notify = (method, params) => send({ jsonrpc: "2.0", method, params });
  function applyContext(ctx) {
    const vars = (ctx && ctx.styles && ctx.styles.variables) || {};
    for (const [k, v] of Object.entries(vars)) if (v) document.documentElement.style.setProperty(k, v);
    if (ctx && ctx.theme) document.documentElement.style.colorScheme = ctx.theme;
  }
  function render(reviews) {
    const list = document.getElementById("list");
    const waiting = reviews.filter((r) => !r.approved);
    if (!waiting.length) { list.className = "empty"; list.textContent = "Nothing to approve."; return resize(); }
    list.className = ""; list.innerHTML = "";
    for (const r of waiting) {
      const row = document.createElement("div"); row.className = "row";
      const body = document.createElement("div");
      body.innerHTML = '<div class="stars"></div><div class="text"></div><div class="meta"></div>';
      body.querySelector(".stars").textContent = "★".repeat(r.rating) + "☆".repeat(5 - r.rating);
      body.querySelector(".text").textContent = r.text;
      body.querySelector(".meta").textContent = r.author + " · " + r.productName;
      const button = document.createElement("button"); button.textContent = "Approve";
      button.onclick = async () => {
        button.disabled = true;
        try { const res = await request("tools/call", { name: "approve_review", arguments: { id: r.id, approved: true } }); render(res.structuredContent.reviews); }
        catch (e) { button.disabled = false; button.textContent = "Try again"; }
      };
      row.append(body, button); list.append(row);
    }
    resize();
  }
  function resize() { notify("ui/notifications/size-changed", { width: document.body.scrollWidth, height: document.documentElement.scrollHeight }); }
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent) return;
    const msg = e.data || {};
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(msg.error) : p.resolve(msg.result); return; }
    if (msg.method === "ui/notifications/tool-result") render((msg.params.structuredContent || {}).reviews || []);
    if (msg.method === "ui/notifications/host-context-changed") applyContext(msg.params);
    if (msg.method === "ui/resource-teardown") send({ jsonrpc: "2.0", id: msg.id, result: {} });
  });
  request("ui/initialize", { protocolVersion: "2026-01-26", appInfo: { name: "Example Reviews inbox", version: "1.0.0" }, appCapabilities: {} })
    .then((r) => { applyContext(r.hostContext); notify("ui/notifications/initialized", {}); });
</script></body></html>`;

// ------------------------------------------------------------------ the app

export interface ReviewsApp {
  url: string;
  manifestUrl: string;
  close(): Promise<void>;
  /** For tests: what the app has seen. */
  state: { install: InstallState | null; emailed: string[]; reviews: Review[] };
}

export async function startReviewsApp(opts: { port?: number; sign?: boolean } = {}): Promise<ReviewsApp> {
  const publisher = generateKeyPairSync("ed25519");
  const publisherJwk = { ...publisher.publicKey.export({ format: "jwk" }), kid: "reviews-1", use: "sig", alg: "EdDSA" };
  const state: ReviewsApp["state"] = { install: null, emailed: [], reviews: [] };
  const seenJti = new Set<string>();
  let base = "";

  /** Checks Open Sell's signed assertion: our install's key, our address, unexpired, not replayed, for this tool. */
  function verifyAssertion(req: IncomingMessage | undefined, tool: string): string | null {
    const header = req?.headers.authorization;
    const token = typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token || !state.install) return "not installed";
    const [h, p, s] = token.split(".");
    if (!h || !p || !s) return "malformed token";
    const ok = verify(null, Buffer.from(`${h}.${p}`), createPublicKey({ key: state.install.publicKey, format: "jwk" }), Buffer.from(s, "base64url"));
    if (!ok) return "bad signature";
    const claims = JSON.parse(Buffer.from(p, "base64url").toString()) as { iss: string; aud: string; exp: number; jti: string; tool: string | null };
    if (claims.iss !== `opensell:install:${state.install.installId}`) return "wrong issuer";
    if (claims.aud !== `${base}/mcp`) return "wrong audience";
    if (claims.exp < Date.now() / 1000) return "expired";
    if (seenJti.has(claims.jti)) return "replayed";
    if (claims.tool !== tool) return "token is for another tool";
    seenJti.add(claims.jti);
    return null;
  }

  const stats = (productId: string) => {
    const list = state.reviews.filter((r) => r.productId === productId && r.approved);
    const avg = list.length ? list.reduce((a, r) => a + r.rating, 0) / list.length : 0;
    return { list: list.slice().reverse(), avg };
  };
  const inboxData = () => ({ reviews: state.reviews.map((r) => ({ ...r, productName: r.productId })) });
  const text = (t: string) => ({ content: [{ type: "text", text: t }] });

  function mcpServer(req: IncomingMessage): Server {
    const server = new Server({ name: "example-reviews", version: "1.4.0" }, { capabilities: { tools: {}, resources: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [...TOOLS.map(({ scopes: _s, destructive: _d, context: _c, ...t }: Record<string, unknown>) => t), ...HANDSHAKE] as never,
    }));
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [{ uri: "ui://reviews/inbox", name: "Review inbox", mimeType: "text/html;profile=mcp-app" }] }));
    server.setRequestHandler(ReadResourceRequestSchema, async (r) => {
      if (r.params.uri !== "ui://reviews/inbox") throw new Error("Unknown resource");
      return { contents: [{ uri: "ui://reviews/inbox", mimeType: "text/html;profile=mcp-app", text: INBOX_HTML, _meta: { ui: { prefersBorder: false } } }] };
    });
    server.setRequestHandler(CallToolRequestSchema, async (r) => {
      const { name } = r.params;
      const args = (r.params.arguments ?? {}) as Record<string, unknown>;
      if (name === "opensell_install") {
        // Proof of possession: the assertion must be signed by the key being registered.
        const candidate = { installId: String(args.installId), siteId: String(args.siteId), publicKey: args.publicKey as JsonWebKey, scopes: (args.scopes as string[]) ?? [] };
        const previous = state.install;
        state.install = candidate;
        const problem = verifyAssertion(req, name);
        if (problem) {
          state.install = previous;
          return { ...text(`Install refused: ${problem}`), isError: true };
        }
        return text("Installed");
      }
      const problem = verifyAssertion(req, name);
      if (problem) return { ...text(`Refused: ${problem}`), isError: true };
      switch (name) {
        case "opensell_uninstall":
          state.install = null;
          state.reviews = [];
          return text("Uninstalled; data deleted");
        case "list_reviews": {
          const { list, avg } = stats(String(args.product_id));
          return list.length ? text(`${list.length} reviews, average ${avg.toFixed(1)}/5:\n${list.map((r) => `${r.rating}/5 ${r.author}: ${r.text}`).join("\n")}`) : text("No reviews yet.");
        }
        case "request_reviews": {
          const ctx = (r.params._meta?.["dev.opensell/context"] ?? {}) as { "customers.opted_in"?: { email: string }[] };
          const people = ctx["customers.opted_in"] ?? [];
          state.emailed.push(...people.map((p) => p.email));
          return text(`Asked ${people.length} customer${people.length === 1 ? "" : "s"} for a review.`);
        }
        case "render_reviews": {
          const product = args.product as { id?: string } | undefined;
          if (!product?.id) return { structuredContent: { format: "blocks", blocks: [{ type: "heading", text: "Reviews" }, { type: "text", text: "Our customers love us.", tone: "muted" }] }, ...text("ok") };
          const { list, avg } = stats(product.id);
          const blocks = list.length
            ? [
                { type: "heading", text: "Reviews" },
                { type: "rating", value: Math.round(avg * 10) / 10, count: list.length },
                { type: "list", items: list.slice(0, 5).map((r) => ({ rating: r.rating, text: r.text, meta: `${r.author} · ${new Date(r.createdAt).toLocaleDateString("en-US", { month: "short", year: "numeric" })}` })) },
              ]
            : [{ type: "heading", text: "Reviews" }, { type: "text", text: "No reviews yet.", tone: "muted" }];
          return { structuredContent: { format: "blocks", blocks }, ...text(JSON.stringify({ format: "blocks", blocks })) };
        }
        case "open_review_inbox":
          return { structuredContent: inboxData(), ...text(`${state.reviews.filter((x) => !x.approved).length} reviews waiting`) };
        case "approve_review": {
          const review = state.reviews.find((x) => x.id === args.id);
          if (review) review.approved = Boolean(args.approved);
          return { structuredContent: inboxData(), ...text(review ? "Saved" : "No such review") };
        }
      }
      return { ...text(`Unknown tool ${name}`), isError: true };
    });
    return server;
  }

  function manifest() {
    const declared = TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchemaHash: hash(t.inputSchema),
      scopes: t.scopes,
      destructive: "destructive" in t ? t.destructive : false,
      context: "context" in t ? t.context : [],
    }));
    const m: Record<string, unknown> = {
      manifestVersion: 1,
      id: "com.example.reviews",
      name: "Example Reviews",
      version: "1.4.0",
      description: "Collect reviews from buyers and show them on product pages.",
      publisher: { name: "Example Ltd", url: "https://example.com", support: "mailto:support@example.com", privacyPolicy: "https://example.com/privacy", keys: `${base}/.well-known/opensell-keys.json` },
      mcp: { url: `${base}/mcp`, transport: "streamable-http", auth: "install-assertion", tools: declared },
      islands: [
        { id: "product-reviews", label: "Product reviews", slots: ["product.below-details"], render: "render_reviews", format: "blocks", scopes: ["products:read"], refresh: "hourly" },
        { id: "reviews-wall", label: "Reviews wall", slots: ["page.section"], render: "render_reviews", format: "blocks", scopes: [], refresh: "daily" },
      ],
      screens: [{ id: "inbox", label: "Reviews", tool: "open_review_inbox", placement: "menu" }],
      launchUrl: "https://example.com/opensell/launch",
      scopes: {
        "products:read": "Show reviews next to the right product.",
        "orders:read": "Find buyers of recent orders to ask for a review.",
        "customers:contact": "Email buyers who agreed to hear from you.",
        "storefront:islands": "Show reviews on your product pages.",
      },
    };
    if (opts.sign !== false) {
      const h = b64(JSON.stringify({ alg: "EdDSA", kid: "reviews-1" }));
      const sig = sign(null, Buffer.from(`${h}.${b64(canonical(m))}`), createPrivateKey(publisher.privateKey.export({ format: "pem", type: "pkcs8" })));
      m.signature = `${h}..${b64(sig)}`;
    }
    return m;
  }

  // A couple of reviews to start with, on whichever product ids Open Sell asks about first.
  const seed = (productId: string) => {
    if (state.reviews.some((r) => r.productId === productId)) return;
    const now = Date.now();
    state.reviews.push(
      { id: randomUUID(), productId, author: "Sam R.", rating: 5, text: "Fits perfectly and looks even better in person.", approved: true, createdAt: new Date(now - 864e5 * 20).toISOString() },
      { id: randomUUID(), productId, author: "Jo P.", rating: 4, text: "Great quality. Runs slightly small, so size up.", approved: true, createdAt: new Date(now - 864e5 * 6).toISOString() },
      { id: randomUUID(), productId, author: "Alex K.", rating: 5, text: "Second pair already. Love them.", approved: false, createdAt: new Date(now - 864e5).toISOString() },
    );
  };

  const http: HttpServer = createServer(async (req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && path === "/manifest.json") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(manifest(), null, 2));
    if (req.method === "GET" && path === "/.well-known/opensell-keys.json") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys: [publisherJwk] }));
    if (path !== "/mcp") return void res.writeHead(404).end("Not found");
    let body: unknown;
    if (req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      body = JSON.parse(Buffer.concat(chunks).toString() || "null");
      const params = (body as { params?: { name?: string; arguments?: { product_id?: string; product?: { id?: string } } } })?.params;
      const pid = params?.arguments?.product_id ?? params?.arguments?.product?.id;
      if (pid) seed(pid);
    }
    // Stateless: a fresh server and transport per request (the MCP SDK's recommended stateless setup).
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const server = mcpServer(req);
    res.on("close", () => void transport.close().then(() => server.close()));
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
  await new Promise<void>((resolve) => http.listen(opts.port ?? 4600, "127.0.0.1", resolve));
  const address = http.address() as { port: number };
  base = `http://localhost:${address.port}`;
  return {
    url: base,
    manifestUrl: `${base}/manifest.json`,
    state,
    close: () => new Promise((resolve) => http.close(() => resolve())),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const app = await startReviewsApp({ port: Number(process.env.PORT) || 4600 });
  console.log(`Example Reviews app: add ${app.manifestUrl} on Open Sell's Apps page (with OPENSELL_APPS_ALLOW_LOCAL=1).`);
}
