import { z } from "zod";

/**
 * Custom apps ("Bookings", "Clients", …) are defined as data, not code: the agent
 * writes an AppDef, Open Sell creates a table for it, and the harness renders it
 * from a fixed component kit (tiles + table / calendar / kanban).
 *
 * Field naming follows EmDash collections (slug, label, type, widget, options,
 * required) and uses a subset of its field types, so an app can later be moved
 * into an EmDash collection field-for-field.
 */

export const FIELD_TYPES = ["string", "text", "number", "integer", "boolean", "datetime", "select"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Widgets refine how a field is entered and shown, as in EmDash. Each is valid for one type. */
export const WIDGETS = { email: "string", phone: "string", url: "string", product: "string", money: "integer", date: "datetime" } as const;
export type Widget = keyof typeof WIDGETS;

export const APP_ICONS = ["calendar", "people", "list", "box", "tag", "star"] as const;

/** System columns on every app table, plus EmDash's reserved field slugs. */
const RESERVED_SLUGS = new Set([
  "id", "created_at", "updated_at", "archived_at", "customer_id", "slug", "status", "author_id", "primary_byline_id", "published_at",
  "scheduled_at", "deleted_at", "version", "live_revision_id", "draft_revision_id", "terms", "bylines", "byline",
  "locale", "translation_group",
]);

const Slug = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,62}$/, "use lowercase letters, digits and underscores, starting with a letter");

export const FieldDefSchema = z.object({
  slug: Slug.describe("Stable identifier and column name, e.g. client_name"),
  label: z.string().min(1).max(60).describe("Shown to the merchant, e.g. Client name"),
  type: z
    .enum(FIELD_TYPES)
    .describe("string = short text, text = long text, integer = whole number, datetime = date and time"),
  widget: z
    .enum(Object.keys(WIDGETS) as [Widget, ...Widget[]])
    .optional()
    .describe("email/phone/url for string; product for string (a Stripe product id, e.g. what a review is about); money (minor units, 2500 = $25.00) for integer; date (no time) for datetime"),
  options: z.array(z.string().min(1).max(60)).min(1).max(50).optional().describe("Required for select fields"),
  required: z.boolean().optional(),
});
export type FieldDef = z.infer<typeof FieldDefSchema>;

export const ViewSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("table"),
    columns: z.array(Slug).optional().describe("Field slugs to show; defaults to all fields"),
  }),
  z.object({
    type: z.literal("calendar"),
    dateField: Slug.describe("A datetime field (not date-only)"),
    durationField: Slug.optional().describe("A number or integer field holding minutes; defaults to 60"),
    titleField: Slug,
    subtitleField: Slug.optional(),
    groupBy: Slug.optional().describe("A select field; each option becomes a column (e.g. staff member)"),
  }),
  z.object({
    type: z.literal("kanban"),
    groupBy: Slug.describe("A select field; each option becomes a column"),
    titleField: Slug,
    subtitleField: Slug.optional(),
  }),
]);
export type ViewDef = z.infer<typeof ViewSchema>;

export const TileSchema = z.object({
  label: z.string().min(1).max(40),
  kind: z.enum(["count", "sum"]),
  field: Slug.optional().describe("For sum: a number or integer field"),
  today: z.boolean().optional().describe("Only include records whose calendar dateField is today"),
  where: z
    .object({ field: Slug, equals: z.union([z.string(), z.number(), z.boolean()]) })
    .optional()
    .describe("Only include records where this field equals the value"),
});
export type TileDef = z.infer<typeof TileSchema>;

/** Widgets whose values identify a person: never published to the website. */
export const PRIVATE_WIDGETS: Widget[] = ["email", "phone"];

/**
 * Which records the website may show, and which of their fields. Off unless set: an app's data
 * is private by default. Published records are built into the site's pages (records sections) and
 * republished whenever they change.
 */
export const PublishSchema = z.object({
  fields: z.array(Slug).min(1).max(20).describe("Field slugs the website may show. Never email or phone fields"),
  where: z
    .array(z.object({ field: Slug, equals: z.union([z.string(), z.number(), z.boolean()]) }))
    .max(5)
    .default([])
    .describe("Only records matching every condition are published, e.g. [{ field: 'approval', equals: 'Approved' }]"),
  sort: z.enum(["newest", "oldest"]).default("newest"),
  limit: z.number().int().min(1).max(500).default(200),
});
export type PublishDef = z.infer<typeof PublishSchema>;

export const AppDefSchema = z.object({
  slug: Slug.describe("Stable identifier, e.g. bookings"),
  label: z.string().min(1).max(40).describe("Menu label, e.g. Bookings"),
  labelSingular: z.string().min(1).max(40).describe("One record, e.g. booking"),
  icon: z.enum(APP_ICONS).default("list"),
  fields: z.array(FieldDefSchema).min(1).max(40),
  view: ViewSchema,
  tiles: z.array(TileSchema).max(4).default([]),
  managed: z.enum(["reviews"]).optional().describe("Set by Open Sell for built-in features; never set it"),
  publish: PublishSchema.nullable().optional().describe("Lets the website show some records (e.g. approved reviews). Omit to keep the app private"),
});
export type AppDef = z.infer<typeof AppDefSchema>;

export class AppDefinitionError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid app definition: ${problems.join("; ")}`);
    this.problems = problems;
  }
}

/** Cross-field checks zod can't express: references point at real fields of the right type. */
export function validateAppDef(def: AppDef): void {
  const problems: string[] = [];
  const bySlug = new Map<string, FieldDef>();
  for (const f of def.fields) {
    if (bySlug.has(f.slug)) problems.push(`duplicate field "${f.slug}"`);
    if (RESERVED_SLUGS.has(f.slug)) problems.push(`"${f.slug}" is reserved; pick another field slug`);
    bySlug.set(f.slug, f);
    if (f.type === "select" && !f.options?.length) problems.push(`select field "${f.slug}" needs options`);
    if (f.widget && WIDGETS[f.widget] !== f.type) problems.push(`widget "${f.widget}" only works on ${WIDGETS[f.widget]} fields`);
  }

  const ref = (slug: string | undefined, where: string, types?: FieldType[]) => {
    if (slug === undefined) return;
    const f = bySlug.get(slug);
    if (!f) problems.push(`${where} refers to unknown field "${slug}"`);
    else if (types && !types.includes(f.type)) problems.push(`${where} must be a ${types.join(" or ")} field`);
    return f;
  };

  const v = def.view;
  if (v.type === "table") v.columns?.forEach((c) => ref(c, "table column"));
  if (v.type === "calendar") {
    if (ref(v.dateField, "calendar dateField", ["datetime"])?.widget === "date") {
      problems.push("calendar dateField needs a time, so it can't use the date widget");
    }
    ref(v.durationField, "calendar durationField", ["number", "integer"]);
    ref(v.titleField, "calendar titleField");
    ref(v.subtitleField, "calendar subtitleField");
    ref(v.groupBy, "calendar groupBy", ["select"]);
  }
  if (v.type === "kanban") {
    ref(v.groupBy, "kanban groupBy", ["select"]);
    ref(v.titleField, "kanban titleField");
    ref(v.subtitleField, "kanban subtitleField");
  }

  for (const t of def.tiles) {
    if (t.kind === "sum") {
      if (!t.field) problems.push(`tile "${t.label}" needs a field to sum`);
      ref(t.field, `tile "${t.label}"`, ["number", "integer"]);
    }
    if (t.where) ref(t.where.field, `tile "${t.label}" filter`);
    if (t.today && v.type !== "calendar") problems.push(`tile "${t.label}" uses today, which needs a calendar view`);
  }

  if (def.publish) {
    for (const slug of def.publish.fields) {
      const f = ref(slug, "published field");
      if (f?.widget && PRIVATE_WIDGETS.includes(f.widget)) problems.push(`"${slug}" is an ${f.widget} field, which is never shown on the website`);
    }
    for (const w of def.publish.where) ref(w.field, "publish filter");
  }

  if (problems.length) throw new AppDefinitionError(problems);
}

/** Builds the validator for record values from an app's fields. */
export function recordSchema(fields: FieldDef[], mode: "create" | "update") {
  const shape: Record<string, z.ZodType> = {};
  for (const f of fields) {
    let s: z.ZodType = fieldValue(f);
    if (mode === "update" || !f.required) s = s.nullable().optional();
    shape[f.slug] = s;
  }
  return z.strictObject(shape);
}

function fieldValue(f: FieldDef): z.ZodType {
  switch (f.type) {
    case "string":
      if (f.widget === "email") return z.email();
      if (f.widget === "url") return z.url();
      if (f.widget === "product") return z.string().regex(/^prod_[A-Za-z0-9]+$/, "a Stripe product id (prod_…)");
      return z.string();
    case "text":
      return z.string();
    case "number":
      return z.number();
    case "integer":
      return z.number().int();
    case "boolean":
      return z.boolean();
    case "datetime":
      // Date-only values stay YYYY-MM-DD; datetimes are stored as UTC ISO strings, like EmDash.
      if (f.widget === "date") return z.iso.date();
      return z.iso
        .datetime({ offset: true })
        .transform((v) => new Date(v).toISOString())
        .describe("ISO 8601 with a UTC offset, e.g. 2026-12-22T10:00:00-08:00");
    case "select":
      return z.enum(f.options as [string, ...string[]]);
  }
}
