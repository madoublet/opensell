import { beforeEach, describe, expect, it } from "vitest";
import { AppsRepo } from "../apps/repo.ts";
import { MemoryCommerce } from "../commerce/memory.ts";
import { migrate, openSqlite } from "../db/index.ts";
import { addToCustomers, customerFields } from "./link.ts";

describe("adding app records to customers", () => {
  let apps: AppsRepo;
  let commerce: MemoryCommerce;
  beforeEach(async () => {
    const db = openSqlite(":memory:");
    await migrate(db);
    apps = new AppsRepo(db);
    commerce = new MemoryCommerce();
    await apps.create({
      slug: "registrations",
      label: "Registrations",
      labelSingular: "registration",
      fields: [
        { slug: "name", label: "Name", type: "string", required: true },
        { slug: "email", label: "Email", type: "string", widget: "email" },
        { slug: "shoe_size", label: "Shoe size", type: "select", options: ["9", "10"] },
        { slug: "notes", label: "Notes", type: "text" },
        { slug: "registered_at", label: "Registered", type: "datetime" },
        { slug: "reg_status", label: "Status", type: "select", options: ["Registered", "Selected"] },
      ],
      view: { type: "table", columns: ["name", "email"] },
    });
  });

  it("finds the email and name fields and keeps short details", async () => {
    const f = customerFields((await apps.get("registrations"))!);
    expect([f.email?.slug, f.name?.slug, f.details.map((d) => d.slug)]).toEqual(["email", "name", ["shoe_size"]]);
  });

  it("creates one customer per email, links records, and never drops consent", async () => {
    const a = await apps.createRecord("registrations", { name: "Matt", email: "Matt@Example.com", shoe_size: "10", notes: "long text stays out" });
    const b = await apps.createRecord("registrations", { name: "Matt again", email: "matt@example.com", shoe_size: "9" });
    const c = await apps.createRecord("registrations", { name: "No email" });
    const first = await addToCustomers({ commerce, apps }, "registrations", [a], { marketingOptIn: () => true });
    const second = await addToCustomers({ commerce, apps }, "registrations", [b, c]);
    expect(first).toMatchObject({ added: 1, updated: 0 });
    expect(second).toMatchObject({ added: 0, updated: 1, skipped: 1 });
    expect(commerce.customers).toHaveLength(1);
    expect(commerce.customers[0]).toMatchObject({ email: "matt@example.com", name: "Matt", source: "Registrations", marketingOptIn: true, details: { shoe_size: "9" } });
    expect((await apps.getRecord("registrations", a.id))?.customerId).toBe(commerce.customers[0]!.id);
  });

  it("refuses apps without an email field", async () => {
    await apps.create({ slug: "notes", label: "Notes", labelSingular: "note", fields: [{ slug: "title", label: "Title", type: "string" }], view: { type: "table", columns: ["title"] } });
    await expect(addToCustomers({ commerce, apps }, "notes", [])).rejects.toThrow("no email field");
  });
});
