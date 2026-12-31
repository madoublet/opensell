import { describe, expect, it } from "vitest";
import { handleSite, type SiteData, type SiteHost } from "@opensell/site/backend";
import { d1Data } from "./cloudflare/d1.ts";
import { dynamoData } from "./aws/dynamo.ts";
import { fakeD1, fakeDynamo } from "./fakes.test-utils.ts";

const SECRET = "s".repeat(64);
const site = "https://shop.example";

function host(data: SiteData, extra: Partial<SiteHost> = {}): SiteHost {
  return { data, secrets: { OPENSELL_SECRET: SECRET }, options: { turnstile: false, assistant: null, shipTo: [] }, readFile: async () => null, ...extra };
}
const adminCall = (h: SiteHost, body: object, secret = SECRET) =>
  handleSite(new Request(`${site}/api/opensell/admin`, { method: "POST", headers: { "x-opensell-secret": secret, "content-type": "application/json" }, body: JSON.stringify(body) }), h).then(async (r) => ({ status: r!.status, body: await r!.json() }));
const fromSite = (path: string, body: object, headers: Record<string, string> = {}) =>
  new Request(`${site}${path}`, { method: "POST", headers: { origin: site, "sec-fetch-site": "same-origin", "x-opensell-site": "1", "content-type": "application/json", "user-agent": "Mozilla/5.0", ...headers }, body: JSON.stringify(body) });

/** The same behaviour from every host's storage. */
describe.each([
  ["Cloudflare D1", () => d1Data(fakeD1())],
  ["AWS DynamoDB", () => dynamoData(fakeDynamo(), "store")],
])("the live site's backend on %s", (_name, make) => {
  it("speaks Open Sell's admin protocol", async () => {
    const h = host(make());
    expect((await adminCall(h, { op: "ping" }, "wrong")).status).toBe(401);
    expect((await adminCall(h, { op: "ping" })).body).toMatchObject({ ok: true });

    const forms = { signup: { id: "signup", fields: [{ slug: "email", label: "Email", type: "string", widget: "email", required: true }] } };
    await adminCall(h, { op: "set", entries: { forms: JSON.stringify(forms), other: "x" } });
    await adminCall(h, { op: "set", entries: { other: null } });
    expect((await adminCall(h, { op: "get" })).body.values).toEqual({ forms: JSON.stringify(forms) });

    // A shopper signs up; Open Sell collects it once, even with two collectors.
    for (const email of ["a@example.com", "b@example.com"]) expect((await handleSite(fromSite("/api/forms/signup", { email }), h))!.status).toBeLessThan(300);
    const first = (await adminCall(h, { op: "submissions" })).body.submissions;
    expect(first.map((s: { data: string }) => JSON.parse(s.data).email).sort()).toEqual(["a@example.com", "b@example.com"]);
    expect((await adminCall(h, { op: "submissions" })).body.submissions).toEqual([]); // claimed
    await adminCall(h, { op: "ack", ids: first.map((s: { id: string }) => s.id) });

    // Page views, visitors (once a day each) and add-to-carts.
    for (let i = 0; i < 3; i++) await handleSite(fromSite("/api/event", { type: "pageview", path: "/shop", referrer: "https://news.example/x" }, { "cf-connecting-ip": "203.0.113.9" }), h);
    await handleSite(fromSite("/api/event", { type: "pageview", path: "/" }, { "cf-connecting-ip": "198.51.100.1" }), h);
    await handleSite(fromSite("/api/event", { type: "add_to_cart", product: "prod_123" }), h);
    const stats = (await adminCall(h, { op: "stats", since: "2000-01-01" })).body;
    const count = (kind: string, key: string) => stats.rows.find((r: { kind: string; key: string }) => r.kind === kind && r.key === key)?.count;
    expect(count("pageview", "/shop")).toBe(3);
    expect(count("referrer", "news.example")).toBe(3);
    expect(count("add_to_cart", "prod_123")).toBe(1);
    expect(stats.visitors).toEqual([{ day: new Date().toISOString().slice(0, 10), count: 2 }]);
    expect((await adminCall(h, { op: "assistant" })).body.entries).toEqual([]);
  });

  it("logs the shopping assistant's answers newest first", async () => {
    const data = make();
    await data.ensure();
    await data.logAssistant({ id: "1", at: "2026-12-01T00:00:00.000Z", question: "q1", answer: "a1", tools: "", cost_micro: 5 });
    await data.logAssistant({ id: "2", at: "2026-12-02T00:00:00.000Z", question: "q2", answer: "a2", tools: "search_products", cost_micro: 7 });
    expect((await adminCall(host(data), { op: "assistant", limit: 1 })).body.entries).toEqual([{ id: "2", at: "2026-12-02T00:00:00.000Z", question: "q2", answer: "a2", tools: "search_products", cost_micro: 7 }]);
  });
});

describe("DynamoDB rate limits", () => {
  it("allow a visitor up to the limit per window", async () => {
    const data = dynamoData(fakeDynamo(), "store");
    const results = [];
    for (let i = 0; i < 7; i++) results.push(await data.allow("form", "203.0.113.9"));
    expect(results).toEqual([true, true, true, true, true, false, false]);
    expect(await data.allow("form", "198.51.100.1")).toBe(true);
  });
});
