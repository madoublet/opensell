import { beforeEach, describe, expect, it } from "vitest";
import { AppsRepo } from "../apps/repo.ts";
import { migrate, openSqlite } from "../db/index.ts";
import { FormsRepo } from "./repo.ts";

describe("FormsRepo", () => {
  let apps: AppsRepo;
  let forms: FormsRepo;
  beforeEach(async () => {
    const db = openSqlite(":memory:");
    await migrate(db);
    apps = new AppsRepo(db);
    forms = new FormsRepo(db, apps);
    await apps.create({
      slug: "registrations",
      label: "Registrations",
      labelSingular: "registration",
      fields: [
        { slug: "name", label: "Name", type: "string", required: true },
        { slug: "email", label: "Email", type: "string", widget: "email", required: true },
        { slug: "size", label: "Shoe size", type: "number" },
        { slug: "subscribe", label: "Email me about drops", type: "boolean" },
        { slug: "stage", label: "Stage", type: "select", options: ["Registered", "Selected"], required: true },
      ],
      view: { type: "kanban", groupBy: "stage", titleField: "name" },
    });
  });

  it("only accepts listed fields and always applies fixed values", async () => {
    await forms.save({ id: "drop-signup", app: "registrations", fields: ["name", "email", "size", "subscribe"], fixed: { stage: "Registered" } });
    const { record } = await forms.submit("drop-signup", { name: " Jamie ", email: "jamie@example.com", size: "10.5", subscribe: "on", stage: "Selected", hacker: "x" });
    expect(record.values).toMatchObject({ name: "Jamie", email: "jamie@example.com", size: 10.5, subscribe: true, stage: "Registered" });
    await expect(forms.submit("drop-signup", { name: "No email" })).rejects.toThrow();
  });

  it("rejects forms that don't fit the app", async () => {
    await expect(forms.save({ id: "x", app: "registrations", fields: ["name", "nope"], fixed: { stage: "Registered" } })).rejects.toThrow('"nope" isn\'t a field');
    await expect(forms.save({ id: "x", app: "registrations", fields: ["name"], fixed: { stage: "Registered" } })).rejects.toThrow('requires "email"');
    await expect(forms.save({ id: "x", app: "registrations", fields: ["name", "email", "stage"], fixed: { stage: "Registered" } })).rejects.toThrow("both");
  });

  it("publishes only what's needed to render the form", async () => {
    await forms.save({ id: "drop-signup", app: "registrations", fields: ["email", "name"], fixed: { stage: "Registered" }, submitLabel: "Register" });
    const pub = await forms.publicForm("drop-signup");
    expect(pub?.fields.map((f) => f.slug)).toEqual(["email", "name"]);
    expect(pub).toMatchObject({ submitLabel: "Register" });
    expect(JSON.stringify(pub)).not.toContain("Registered"); // fixed values stay private
    expect(pub?.consentLabel).toBe("Email me about new drops and offers"); // email forms offer the opt-in by default
  });

  it("records marketing consent only when the box is ticked, and hides it without an email", async () => {
    await forms.save({ id: "drop-signup", app: "registrations", fields: ["name", "email"], fixed: { stage: "Registered" } });
    expect((await forms.submit("drop-signup", { name: "A", email: "a@example.com" })).marketingOptIn).toBe(false);
    expect((await forms.submit("drop-signup", { name: "B", email: "b@example.com", _marketing: true })).marketingOptIn).toBe(true);
    await forms.save({ id: "drop-signup", app: "registrations", fields: ["name", "email"], fixed: { stage: "Registered" }, marketingConsent: null });
    expect((await forms.submit("drop-signup", { name: "C", email: "c@example.com", _marketing: true })).marketingOptIn).toBe(false);
    expect((await forms.publicForm("drop-signup"))?.consentLabel).toBeNull();
  });
});
