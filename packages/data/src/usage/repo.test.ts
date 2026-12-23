import { describe, expect, it } from "vitest";
import { migrate, openSqlite } from "../db/index.ts";
import { UsageRepo } from "./repo.ts";

describe("UsageRepo", () => {
  it("totals per session and flags unknown pricing", async () => {
    const db = openSqlite(":memory:");
    await migrate(db);
    const usage = new UsageRepo(db);
    const base = { provider: "p", model: "m" };
    expect(await usage.totals({})).toEqual({ inputTokens: 0, outputTokens: 0, costUsd: 0, costIncomplete: false, calls: 0 });

    await usage.record({ ...base, sessionId: "a", inputTokens: 1000, outputTokens: 200, costUsd: 0.002 });
    await usage.record({ ...base, sessionId: "a", inputTokens: 500, outputTokens: 100, costUsd: 0.001 });
    await usage.record({ ...base, sessionId: "b", inputTokens: 10, outputTokens: 5, costUsd: null });

    const a = await usage.totals({ sessionId: "a" });
    expect(a).toMatchObject({ inputTokens: 1500, outputTokens: 300, calls: 2, costIncomplete: false });
    expect(a.costUsd).toBeCloseTo(0.003);
    expect(await usage.totals({})).toMatchObject({ calls: 3, costIncomplete: true });
    expect(await usage.totals({ since: new Date(Date.now() + 60_000) })).toMatchObject({ calls: 0 });
    await db.destroy();
  });
});

describe("UsageRepo.totalsByAgent", () => {
  it("splits spend by agent", async () => {
    const db = openSqlite(":memory:");
    await migrate(db);
    const usage = new UsageRepo(db);
    await usage.record({ sessionId: "s", provider: "p", model: "a", inputTokens: 100, outputTokens: 10, costUsd: 0.001 });
    await usage.record({ sessionId: "s", agent: "designer", provider: "p", model: "img", inputTokens: 20, outputTokens: 1500, costUsd: 0.068 });
    const by = await usage.totalsByAgent({ sessionId: "s" });
    expect(Object.keys(by).sort()).toEqual(["assistant", "designer"]);
    expect(by.designer!.costUsd).toBeCloseTo(0.068);
    await db.destroy();
  });
});
