import { randomBytes } from "node:crypto";
import { migrate, openSqlite } from "@opensell/data";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startReviewsApp, type ReviewsApp } from "../../../examples/reviews-app/server.ts";
import { AppHost, type ContextProvider } from "./host.ts";
import { createFetcher, isBlockedAddress, type Fetcher } from "./net.ts";
import { AppStore } from "./store.ts";

const context: ContextProvider = {
  async get(name, { pii }) {
    if (name === "customers.opted_in") return [{ email: "ann@example.com", name: "Ann" }];
    if (name === "orders.recent") return [{ number: "7KQ2M9XA", items: ["Runner"], ...(pii ? { email: "ann@example.com" } : {}) }];
    return null;
  },
};

async function host(fetch: Fetcher = createFetcher({ allowLocal: true })) {
  const db = openSqlite(":memory:");
  await migrate(db);
  const store = new AppStore(db);
  return { host: new AppHost({ store, masterKey: randomBytes(32), fetch, context }), store };
}

/** A fetcher that rewrites the app's manifest on the way in, to simulate a publisher changing it. */
const rewriting = (change: (m: Record<string, unknown>) => void): Fetcher => {
  const real = createFetcher({ allowLocal: true });
  return async (url, req) => {
    const res = await real(url, req);
    if (!url.endsWith("/manifest.json")) return res;
    const m = JSON.parse(res.body);
    change(m);
    return { ...res, body: JSON.stringify(m) };
  };
};

describe("apps: install, consent and the policy gate", () => {
  let app: ReviewsApp;
  beforeAll(async () => {
    app = await startReviewsApp({ port: 0 });
  });
  afterAll(() => app.close());

  it("shows a signed app's consent, installs it with the handshake, and gates every call", async () => {
    const { host: h, store } = await host();
    const consent = await h.preview(app.manifestUrl);
    expect(consent.verified).toBe(true);
    expect(consent.warnings).toEqual([]);
    expect(consent.scopes.map((s) => s.id)).toEqual(["customers:contact", "orders:read", "products:read", "storefront:islands"]);
    expect(consent.scopes.find((s) => s.id === "customers:contact")).toMatchObject({ sensitive: true, reason: "Email buyers who agreed to hear from you." });
    expect(Object.fromEntries(consent.tools.map((t) => [t.name, t.forAssistant]))).toEqual({ list_reviews: true, request_reviews: true, render_reviews: false, open_review_inbox: false, approve_review: false });

    await expect(h.install(app.manifestUrl, "sha256-" + "0".repeat(64))).rejects.toThrow(/changed since you reviewed/);
    const install = await h.install(app.manifestUrl, consent.manifestHash);
    expect(install.status).toBe("active");
    expect(app.state.install?.installId).toBe(install.installId); // the app verified our proof of the key

    // A read tool: straight through, signed for that tool.
    const reviews = await h.callTool("com.example.reviews", "list_reviews", { product_id: "prod_run" }, "assistant");
    expect(JSON.stringify(reviews)).toContain("average 4.5/5");

    // Unknown fields, the wrong caller and app-only tools are refused in code.
    await expect(h.callTool("com.example.reviews", "list_reviews", { product_id: "x", sneaky: 1 }, "assistant")).rejects.toThrow(/unknown field sneaky/);
    await expect(h.callTool("com.example.reviews", "render_reviews", { slot: "page.section" }, "assistant")).rejects.toThrow(/can't be called by the assistant/);
    await expect(h.callTool("com.example.reviews", "approve_review", { id: "x", approved: true }, "assistant")).rejects.toThrow(/can't be called by the assistant/);
    expect(await h.callTool("com.example.reviews", "approve_review", { id: "x", approved: true }, "screen")).toMatchObject({ structuredContent: { reviews: expect.any(Array) } });

    // A destructive tool waits for the merchant, then runs that exact call once, with only the granted context.
    const first = await h.callTool("com.example.reviews", "request_reviews", { days: 14 }, "assistant");
    expect(first).toMatchObject({ needsApproval: true, tool: "request_reviews" });
    expect(app.state.emailed).toEqual([]);
    const id = (first as { approvalId: string }).approvalId;
    expect(h.decide(id, true)).not.toBeNull();
    expect(await h.callTool("com.example.reviews", "request_reviews", { days: 30 }, "assistant")).toMatchObject({ needsApproval: true }); // different arguments
    expect(JSON.stringify(await h.callTool("com.example.reviews", "request_reviews", { days: 14 }, "assistant"))).toContain("Asked 1 customer");
    expect(app.state.emailed).toEqual(["ann@example.com"]);
    expect(await h.callTool("com.example.reviews", "request_reviews", { days: 14 }, "assistant")).toMatchObject({ needsApproval: true }); // the approval was used up

    // Every call is in the audit log, refusals included, with arguments hashed.
    const log = await store.calls("com.example.reviews");
    expect(log.some((e) => e.outcome === "refused" && e.tool === "render_reviews")).toBe(true);
    expect(JSON.stringify(log)).not.toContain("prod_run");

    // The kill switch stops calls at once.
    await h.setEnabled("com.example.reviews", false);
    await expect(h.callTool("com.example.reviews", "list_reviews", { product_id: "prod_run" }, "assistant")).rejects.toThrow(/turned off/);
    await h.setEnabled("com.example.reviews", true);

    await h.uninstall("com.example.reviews");
    expect(app.state.install).toBeNull();
    expect(await store.get("com.example.reviews")).toBeNull();
  });

  it("renders islands as typed blocks and opens MCP Apps screens", async () => {
    const { host: h } = await host();
    await h.install(app.manifestUrl, (await h.preview(app.manifestUrl)).manifestHash);
    const island = await h.renderIsland("com.example.reviews", "product-reviews", "product.below-details", { id: "prod_tee", name: "Tee", url: "https://shop.example/products/tee" });
    expect(island.format).toBe("blocks");
    expect(island).toMatchObject({ blocks: [{ type: "heading" }, { type: "rating", value: 4.5, count: 2 }, { type: "list" }] });
    await expect(h.renderIsland("com.example.reviews", "product-reviews", "page.section")).rejects.toThrow(/can't go there/);

    const screen = await h.openScreen("com.example.reviews", "inbox");
    expect(screen.html).toContain("ui/initialize");
    expect(screen.prefersBorder).toBe(false);
    expect(screen.toolResult.structuredContent).toHaveProperty("reviews");
    await h.uninstall("com.example.reviews");
  });

  it("refuses a manifest whose signature doesn't match, and pauses an app whose update widens it", async () => {
    const tampered = await host(rewriting((m) => (m.name = "Totally Legit Reviews")));
    await expect(tampered.host.preview(app.manifestUrl)).rejects.toThrow(/signature doesn't match/);

    let widen = false;
    const { host: h } = await host(
      rewriting((m) => {
        delete m.signature; // re-signing would need the publisher's key; test the unsigned path
        if (widen) (m.scopes as Record<string, string>)["analytics:read"] = "Show trends.";
      }),
    );
    const consent = await h.preview(app.manifestUrl);
    expect(consent.verified).toBe(false);
    expect(consent.warnings[0]).toMatch(/isn't signed/);
    await h.install(app.manifestUrl, consent.manifestHash);
    widen = true;
    const paused = await h.recheck("com.example.reviews");
    expect(paused.status).toBe("paused");
    expect(paused.pending?.widened).toEqual(["asks for a new permission: Read your dashboard's totals"]);
    await expect(h.callTool("com.example.reviews", "list_reviews", { product_id: "p" }, "assistant")).rejects.toThrow(/paused/);
    const approved = await h.approveUpdate("com.example.reviews", paused.pending!.manifestHash);
    expect(approved).toMatchObject({ status: "active", pending: null });
    expect(approved.scopes).toContain("analytics:read");
    await h.uninstall("com.example.reviews");
  });
});

describe("apps: outbound network rules", () => {
  it("blocks private, loopback, link-local and metadata addresses", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.20.1.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) expect(isBlockedAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) expect(isBlockedAddress(ip)).toBe(false);
  });

  it("refuses plain http and private addresses unless local development is on", async () => {
    const fetch = createFetcher();
    await expect(fetch("http://example.com/manifest.json", { method: "GET" })).rejects.toThrow(/https/);
    await expect(fetch("https://127.0.0.1/manifest.json", { method: "GET" })).rejects.toThrow(/Private/);
    await expect(fetch("https://localhost:9/manifest.json", { method: "GET" })).rejects.toThrow(/private address/);
  });
});
