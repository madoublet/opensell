import { describe, expect, it } from "vitest";
import { AppsRepo, migrate, openSqlite, type CommerceProvider, type ProductUpdate } from "@opensell/data";
import type { ImageGenerator } from "./providers/openrouter-image.ts";
import { storeTools, type ImageStudio } from "./tools.ts";
import type { ModelProvider, TurnEvent, TurnInput } from "./types.ts";

async function deps() {
  const db = openSqlite(":memory:");
  await migrate(db);
  const updates: ({ id: string } & ProductUpdate)[] = [];
  const commerce = {
    name: "fake",
    listProducts: async () => [{ id: "prod_1", name: "Runner", description: null, active: true, priceId: "p", unitAmount: 100, currency: "usd", interval: null, images: ["http://old.jpg"], checkoutUrl: null, dashboardUrl: "" }],
    updateProduct: async (id: string, u: ProductUpdate) => {
      updates.push({ id, ...u });
      return {} as never;
    },
  } as unknown as CommerceProvider;
  const generator: ImageGenerator = {
    name: "fake",
    model: "img-model",
    generate: async () => ({ data: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg", usage: { agent: "designer", model: "img-model", inputTokens: 20, outputTokens: 1500, costUsd: 0.07 } }),
  };
  const uploads: string[] = [];
  const images: ImageStudio = {
    generator,
    upload: async (img) => {
      uploads.push(img.filename);
      return { url: "/site/media/a.jpg", publicUrl: "https://shop.example/media/a.jpg", image: { src: "/media/a.jpg", alt: img.alt } };
    },
  };
  return { db, commerce, images, updates, uploads };
}

describe("Designer (generate_image)", () => {
  it("reports its spend, uploads the image and makes it the product's main photo", async () => {
    const d = await deps();
    const tool = storeTools({ commerce: d.commerce, website: null, apps: new AppsRepo(d.db), forms: null, images: d.images, builder: null }).find((t) => t.name === "generate_image")!;
    const events: TurnEvent[] = [];
    const input = tool.input.parse({ description: "A white everyday running sneaker", purpose: "product", alt: "White running sneaker", product_id: "prod_1" });
    const result = (await tool.run(input, { emit: (e) => events.push(e) })) as { image: { id: string }; attachedToProduct: string };
    expect(events).toEqual([
      { type: "activity", agent: "designer", state: "start" },
      { type: "activity", agent: "designer", state: "end" },
      { type: "usage", usage: expect.objectContaining({ agent: "designer", costUsd: 0.07 }) },
    ]);
    expect(d.uploads[0]).toMatch(/^white-running-sneaker-\d+\.jpg$/);
    expect(result).toMatchObject({ image: { src: "/media/a.jpg" }, attachedToProduct: "Runner", usedAsLogo: false });
    expect(d.updates).toEqual([{ id: "prod_1", images: ["https://shop.example/media/a.jpg", "http://old.jpg"] }]);
    expect(tool.display?.(result)).toEqual({ image: "/site/media/a.jpg" });
  });
});

describe("Builder (ask_builder)", () => {
  it("runs the job with every tool but itself and tags what it does as the builder's", async () => {
    const d = await deps();
    let seen: TurnInput | null = null;
    const builder: ModelProvider = {
      name: "fake",
      model: "big-model",
      runTurn: async (input) => {
        seen = input;
        input.onEvent?.({ type: "usage", usage: { model: "big-model", inputTokens: 1000, outputTokens: 200, costUsd: 0.004 } });
        input.onEvent?.({ type: "action", action: { tool: "list_apps", input: {}, ok: true, result: [] } });
        return { text: "Built two apps.", transcript: [], actions: [{ tool: "list_apps", input: {}, ok: true, result: [] }] };
      },
    };
    const tools = storeTools({ commerce: null, website: null, apps: new AppsRepo(d.db), forms: null, images: null, builder: { provider: builder, system: "be a builder" } });
    const events: TurnEvent[] = [];
    const result = await tools.find((t) => t.name === "ask_builder")!.run({ task: "Set up bookings and a client list for a salon" }, { emit: (e) => events.push(e) });
    expect(result).toEqual({ report: "Built two apps.", steps: 1 });
    expect(seen!.tools.map((t) => t.name)).not.toContain("ask_builder");
    expect(seen!.system).toBe("be a builder");
    expect(events.map((e) => (e.type === "usage" ? e.usage.agent : e.type === "action" ? e.action.agent : e.type === "activity" ? `${e.agent}:${e.state}` : `${e.type}:${e.tool}`))).toEqual([
      "builder:start",
      "builder",
      "builder",
      "builder:end",
    ]);
  });
});
