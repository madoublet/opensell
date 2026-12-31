import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate, openSqlite, type Db } from "../db/index.ts";
import { AppsRepo } from "./repo.ts";
import { AppDefinitionError } from "./schema.ts";

const bookings = {
  slug: "bookings",
  label: "Bookings",
  labelSingular: "booking",
  icon: "calendar",
  fields: [
    { slug: "client", label: "Client", type: "string", required: true },
    { slug: "service", label: "Service", type: "string" },
    { slug: "stylist", label: "Stylist", type: "select", options: ["Isla", "Ben"] },
    { slug: "starts_at", label: "Starts", type: "datetime", required: true },
    { slug: "minutes", label: "Length (min)", type: "integer" },
    { slug: "deposit", label: "Deposit", type: "integer", widget: "money" },
    { slug: "paid", label: "Paid", type: "boolean" },
  ],
  view: { type: "calendar", dateField: "starts_at", durationField: "minutes", titleField: "client", subtitleField: "service", groupBy: "stylist" },
  tiles: [{ label: "Booked", kind: "count", today: true }],
};

describe("AppsRepo", () => {
  let db: Db;
  let apps: AppsRepo;
  beforeEach(async () => {
    db = openSqlite(":memory:");
    await migrate(db);
    apps = new AppsRepo(db);
  });
  afterEach(() => db.destroy());

  it("creates an app and round-trips typed records", async () => {
    await apps.create(bookings);
    expect((await apps.list()).map((a) => a.slug)).toEqual(["bookings"]);

    const rec = await apps.createRecord("bookings", {
      client: "Ella B.",
      stylist: "Isla",
      starts_at: "2026-12-22T10:00:00-08:00",
      minutes: 90,
      deposit: 3000,
      paid: true,
    });
    expect(rec.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(rec.values).toMatchObject({ client: "Ella B.", minutes: 90, deposit: 3000, paid: true, service: null });
    expect(rec.values.starts_at).toBe("2026-12-22T18:00:00.000Z"); // normalised to UTC

    const updated = await apps.updateRecord("bookings", rec.id, { paid: false, service: "Cut" });
    expect(updated.values).toMatchObject({ paid: false, service: "Cut", client: "Ella B." });

    await apps.deleteRecord("bookings", rec.id);
    expect(await apps.listRecords("bookings")).toEqual([]);
  });

  it("deletes an app with its records, and the slug can be reused", async () => {
    await apps.create(bookings);
    await apps.createRecord("bookings", { client: "Ella B.", starts_at: "2026-03-02T10:00:00Z" });
    await apps.delete("bookings");
    expect(await apps.list()).toEqual([]);
    await expect(apps.listRecords("bookings")).rejects.toThrow();
    await apps.create(bookings);
    expect(await apps.listRecords("bookings")).toEqual([]);
  });

  it("archives and restores records by filter, hiding archived ones from lists", async () => {
    await apps.create(bookings);
    const a = await apps.createRecord("bookings", { client: "A", starts_at: "2026-03-02T10:00:00Z", stylist: "Isla" });
    const b = await apps.createRecord("bookings", { client: "B", starts_at: "2026-03-02T11:00:00Z", stylist: "Ben" });
    expect(await apps.archiveRecords("bookings", { where: { stylist: "Isla" } })).toBe(1);
    expect((await apps.listRecords("bookings")).map((r) => r.id)).toEqual([b.id]);
    expect((await apps.listRecords("bookings", { archived: true }))[0]).toMatchObject({ id: a.id, archivedAt: expect.any(String) });
    expect(await apps.archiveRecords("bookings", { olderThanDays: 1 })).toBe(0); // both were just created
    expect(await apps.archiveRecords("bookings", { ids: [a.id] }, false)).toBe(1);
    expect(await apps.listRecords("bookings")).toHaveLength(2);
    await expect(apps.archiveRecords("bookings", { where: { nope: "x" } })).rejects.toThrow('no field "nope"');
  });

  it("validates record values against the fields", async () => {
    await apps.create(bookings);
    const at = "2026-12-22T10:00:00Z";
    await expect(apps.createRecord("bookings", { starts_at: at })).rejects.toThrow(); // client required
    await expect(apps.createRecord("bookings", { client: "X", starts_at: "2026-12-22T10:00" })).rejects.toThrow(); // no offset
    await expect(apps.createRecord("bookings", { client: "X", starts_at: at, stylist: "Zoe" })).rejects.toThrow();
    await expect(apps.createRecord("bookings", { client: "X", starts_at: at, deposit: 9.99 })).rejects.toThrow();
    await expect(apps.createRecord("bookings", { client: "X", starts_at: at, nope: 1 })).rejects.toThrow();
    const rec = await apps.createRecord("bookings", { client: "X", starts_at: at });
    await expect(apps.updateRecord("bookings", rec.id, { client: null })).rejects.toThrow("can't be empty");
  });

  it("rejects views and widgets that don't fit the fields", async () => {
    const bad = {
      ...bookings,
      fields: [...bookings.fields, { slug: "email", label: "Email", type: "integer", widget: "email" }],
      view: { ...bookings.view, groupBy: "client", titleField: "nobody" },
    };
    const err = await apps.create(bad).catch((e) => e);
    expect(err).toBeInstanceOf(AppDefinitionError);
    expect(err.problems).toEqual([
      'widget "email" only works on string fields',
      'calendar titleField refers to unknown field "nobody"',
      "calendar groupBy must be a select field",
    ]);
    expect(await apps.list()).toEqual([]);
  });

  it("adds fields and select options without losing data, but never retypes", async () => {
    await apps.create(bookings);
    await apps.createRecord("bookings", { client: "Ella", starts_at: "2026-12-22T10:00:00Z", stylist: "Isla" });

    await apps.update("bookings", {
      fields: [
        { slug: "stylist", label: "Stylist", type: "select", options: ["Isla", "Ben", "Zoe"] },
        { slug: "notes", label: "Notes", type: "text" },
      ],
    });
    const rec = await apps.createRecord("bookings", { client: "Sam", starts_at: "2026-12-22T11:00:00Z", stylist: "Zoe", notes: "New" });
    expect(rec.values).toMatchObject({ stylist: "Zoe", notes: "New" });
    expect(await apps.listRecords("bookings")).toHaveLength(2);

    await expect(apps.update("bookings", { fields: [{ slug: "minutes", label: "Length", type: "string" }] })).rejects.toThrow(
      "can't change type",
    );
  });

  it("rejects duplicate slugs, reserved field slugs and unsafe identifiers", async () => {
    await apps.create(bookings);
    await expect(apps.create(bookings)).rejects.toThrow("already exists");
    await expect(apps.create({ ...bookings, slug: "x; drop table custom_apps" })).rejects.toThrow();
    await expect(
      apps.create({ ...bookings, slug: "other", fields: [{ slug: "status", label: "Status", type: "string" }], view: { type: "table" }, tiles: [] }),
    ).rejects.toThrow("reserved");
  });

  it("publishes only the chosen records and fields, never contact details", async () => {
    const reviews = {
      slug: "reviews",
      label: "Reviews",
      labelSingular: "Review",
      fields: [
        { slug: "name", label: "Name", type: "string", required: true },
        { slug: "email", label: "Email", type: "string", widget: "email" },
        { slug: "product", label: "Product", type: "string", widget: "product" },
        { slug: "rating", label: "Rating", type: "select", options: ["1", "2", "3", "4", "5"] },
        { slug: "body", label: "Review", type: "text" },
        { slug: "approval", label: "Approval", type: "select", options: ["Pending", "Approved"] },
      ],
      view: { type: "kanban", groupBy: "approval", titleField: "name" },
    };
    await expect(apps.create({ ...reviews, publish: { fields: ["name", "email"] } })).rejects.toThrow(/never shown on the website/);
    await apps.create(reviews);
    expect(await apps.publicCollections()).toEqual({}); // private until it publishes

    await expect(apps.createRecord("reviews", { name: "A", product: "not-a-product" })).rejects.toThrow();
    await apps.createRecord("reviews", { name: "Ana", email: "ana@example.com", product: "prod_a", rating: "5", body: "Great", approval: "Approved" });
    await apps.createRecord("reviews", { name: "Bo", email: "bo@example.com", product: "prod_a", rating: "1", body: "Spam", approval: "Pending" });
    const archived = await apps.createRecord("reviews", { name: "Cy", product: "prod_a", rating: "4", approval: "Approved" });
    await apps.archiveRecords("reviews", { ids: [archived.id] });

    await apps.update("reviews", { publish: { fields: ["name", "product", "rating", "body"], where: [{ field: "approval", equals: "Approved" }], sort: "newest", limit: 200 } });
    const { reviews: published } = await apps.publicCollections();
    expect(published!.fields.map((f) => f.slug)).toEqual(["name", "product", "rating", "body"]);
    expect(published!.records.map((r) => r.values)).toEqual([{ name: "Ana", product: "prod_a", rating: "5", body: "Great" }]);
    expect(JSON.stringify(published)).not.toContain("@example.com");

    await apps.update("reviews", { publish: null });
    expect(await apps.publicCollections()).toEqual({});
  });
});
