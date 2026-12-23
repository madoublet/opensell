import { z } from "zod";
import type { AppsRepo, AppRecord } from "../apps/repo.ts";
import type { FieldDef } from "../apps/schema.ts";
import type { Db } from "../db/index.ts";

/**
 * A website form that writes into a custom app. It's an explicit, limited bridge:
 * visitors can only fill the listed `fields`; `fixed` values are always set by Open Sell
 * (e.g. status = "Registered"), so a visitor can't choose them; and nothing is ever read
 * back out to the site.
 */
export const SiteFormDefSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, "lowercase letters, digits and hyphens").describe("e.g. drop-signup"),
  app: z.string().describe("Slug of the custom app submissions go into"),
  fields: z.array(z.string()).min(1).max(20).describe("Field slugs visitors fill in, in display order"),
  fixed: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .default({})
    .describe("Values set on every submission, e.g. { status: 'Registered', drop: 'Night Runner' }"),
  submitLabel: z.string().min(1).max(40).default("Submit"),
  successMessage: z.string().min(1).max(200).default("Thanks — you're in."),
  addToCustomers: z
    .boolean()
    .default(true)
    .describe("Also add each person to the store's customers (needs an email field in the form). On by default"),
  marketingConsent: z
    .string()
    .max(120)
    .nullable()
    .default("Email me about new drops and offers")
    .describe("Label of an optional, unticked marketing opt-in checkbox shown when the form asks for an email; null hides it"),
});
export type SiteFormDef = z.infer<typeof SiteFormDefSchema>;

/** What the website needs to render a form. Contains no submitted data. */
export interface PublicForm {
  id: string;
  submitLabel: string;
  successMessage: string;
  consentLabel: string | null; // the marketing opt-in checkbox, when the form has one
  fields: Pick<FieldDef, "slug" | "label" | "type" | "widget" | "options" | "required">[];
}

export class FormsRepo {
  private db: Db;
  private apps: AppsRepo;
  private onChange: () => Promise<void>;

  /** `onChange` runs after a form is saved or deleted, e.g. to publish forms to the site. */
  constructor(db: Db, apps: AppsRepo, onChange: () => Promise<void> = async () => {}) {
    this.db = db;
    this.apps = apps;
    this.onChange = onChange;
  }

  async list(): Promise<SiteFormDef[]> {
    const rows = await this.db.selectFrom("site_forms").select("definition").orderBy("created_at").execute();
    return rows.map((r) => SiteFormDefSchema.parse(JSON.parse(r.definition)));
  }

  async get(id: string): Promise<SiteFormDef | null> {
    const row = await this.db.selectFrom("site_forms").select("definition").where("id", "=", id).executeTakeFirst();
    return row ? (SiteFormDefSchema.parse(JSON.parse(row.definition))) : null;
  }

  /** Creates or replaces a form after checking it against the app's fields. */
  async save(input: unknown): Promise<SiteFormDef> {
    const def = SiteFormDefSchema.parse(input);
    const app = await this.apps.get(def.app);
    if (!app) throw new Error(`No app called "${def.app}"`);
    const bySlug = new Map(app.fields.map((f) => [f.slug, f]));
    const problems: string[] = [];
    for (const slug of [...def.fields, ...Object.keys(def.fixed)]) {
      if (!bySlug.has(slug)) problems.push(`"${slug}" isn't a field of ${app.label}`);
    }
    for (const slug of def.fields) if (slug in def.fixed) problems.push(`"${slug}" can't be both filled in and fixed`);
    for (const f of app.fields) {
      if (f.required && !def.fields.includes(f.slug) && !(f.slug in def.fixed)) {
        problems.push(`${app.label} requires "${f.slug}", so the form must ask for it or fix it`);
      }
    }
    if (problems.length) throw new Error(problems.join("; "));

    const now = new Date().toISOString();
    await this.db
      .insertInto("site_forms")
      .values({ id: def.id, definition: JSON.stringify(def), created_at: now, updated_at: now })
      .onConflict((oc) => oc.column("id").doUpdateSet({ definition: JSON.stringify(def), updated_at: now }))
      .execute();
    await this.onChange();
    return def;
  }

  async delete(id: string): Promise<void> {
    await this.db.deleteFrom("site_forms").where("id", "=", id).execute();
    await this.onChange();
  }

  /** Every form as the site renders it, keyed by id. */
  async publicForms(): Promise<Record<string, PublicForm>> {
    const out: Record<string, PublicForm> = {};
    for (const def of await this.list()) {
      const form = await this.publicForm(def.id);
      if (form) out[def.id] = form;
    }
    return out;
  }

  async publicForm(id: string): Promise<PublicForm | null> {
    const def = await this.get(id);
    const app = def && (await this.apps.get(def.app));
    if (!def || !app) return null;
    const fields = def.fields
      .map((slug) => app.fields.find((f) => f.slug === slug))
      .filter((f): f is FieldDef => f !== undefined)
      .map(({ slug, label, type, widget, options, required }) => ({ slug, label, type, widget, options, required }));
    // The opt-in only makes sense when the form collects an email to send to.
    const asksEmail = fields.some((f) => f.widget === "email" || /^e-?mail/i.test(f.slug));
    return { id: def.id, submitLabel: def.submitLabel, successMessage: def.successMessage, consentLabel: asksEmail ? def.marketingConsent : null, fields };
  }

  /**
   * Turns raw form input (strings from an HTML form) into a record in the form's app.
   * Unlisted fields are dropped and fixed values always win.
   */
  async submit(id: string, raw: Record<string, unknown>): Promise<{ def: SiteFormDef; record: AppRecord; marketingOptIn: boolean }> {
    const def = await this.get(id);
    if (!def) throw new Error("This form no longer exists");
    const app = await this.apps.get(def.app);
    if (!app) throw new Error("This form's app no longer exists");
    const values: Record<string, unknown> = {};
    for (const slug of def.fields) {
      const field = app.fields.find((f) => f.slug === slug);
      const value = coerce(field, raw[slug]);
      if (field && value !== undefined) values[slug] = value;
    }
    const marketingOptIn = def.marketingConsent !== null && (raw._marketing === true || raw._marketing === "on" || raw._marketing === "true");
    return { def, record: await this.apps.createRecord(def.app, { ...values, ...def.fixed }), marketingOptIn };
  }
}

/** HTML forms send strings; convert them to what the app's field expects. Empty means "not given". */
function coerce(field: FieldDef | undefined, value: unknown): unknown {
  if (!field) return undefined;
  if (field.type === "boolean") return value === true || value === "on" || value === "true";
  if (value === undefined || value === null || value === "") return undefined;
  const s = String(value).trim().slice(0, 2000);
  if (field.type === "number") return Number(s);
  if (field.type === "integer") return field.widget === "money" ? Math.round(Number(s) * 100) : Number(s);
  if (field.type === "datetime" && field.widget !== "date" && !/[zZ]|[+-]\d\d:\d\d$/.test(s)) return new Date(s).toISOString();
  return s;
}
