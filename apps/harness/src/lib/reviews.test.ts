import { describe, expect, it } from "vitest";
import { AppsRepo, FormsRepo, migrate, openSqlite } from "@opensell/data";
import { ensureReviews } from "./reviews.ts";

describe("built-in reviews", () => {
  it("sets up its own data and form, publishes only approved reviews, and can't be edited away", async () => {
    const db = openSqlite(":memory:");
    await migrate(db);
    const apps = new AppsRepo(db);
    const forms = new FormsRepo(db, apps);
    await ensureReviews(apps, forms, { enabled: true, moderate: true, heading: "Reviews" });

    const form = (await forms.get("store-reviews"))!;
    expect(form.fixed).toEqual({ approval: "Pending" });
    await expect(apps.update("store_reviews", { label: "Mine" })).rejects.toThrow(/built into Open Sell/);
    await expect(apps.delete("store_reviews")).rejects.toThrow(/built into Open Sell/);

    // A shopper's review arrives through the form: it waits, then shows once approved.
    const { record } = await forms.submit("store-reviews", { name: "Ana", email: "ana@example.com", rating: "5", body: "Great", product: "prod_a", approval: "Approved" });
    expect(record.values.approval).toBe("Pending"); // a shopper can't approve their own review
    expect((await apps.publicCollections()).store_reviews!.records).toEqual([]);
    await apps.updateRecord("store_reviews", record.id, { approval: "Approved" });
    const published = (await apps.publicCollections()).store_reviews!;
    expect(published.records[0]!.values).toEqual({ name: "Ana", product: "prod_a", rating: "5", title: null, body: "Great" });
    expect(JSON.stringify(published)).not.toContain("ana@example.com");

    // Turning approval off: new reviews show straight away.
    await ensureReviews(apps, forms, { enabled: true, moderate: false, heading: "Reviews" });
    expect((await forms.get("store-reviews"))!.fixed).toEqual({ approval: "Approved" });
  });
});
