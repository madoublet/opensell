import type { AppDef, FieldDef } from "../apps/schema.ts";
import type { AppRecord, AppsRepo } from "../apps/repo.ts";
import type { CommerceProvider } from "../commerce/types.ts";

/**
 * Adding app records (registrations, bookings, sign-ups…) to the store's customers, which
 * live in the commerce provider (Stripe). A record needs an email field to be added; the
 * customer is matched by email, so adding the same person twice updates one customer.
 */

/** Which of an app's fields hold the email, name and phone, and which go along as details. */
export function customerFields(app: AppDef): { email: FieldDef | null; name: FieldDef | null; phone: FieldDef | null; details: FieldDef[] } {
  const email = app.fields.find((f) => f.widget === "email") ?? app.fields.find((f) => /^e-?mail/i.test(f.slug)) ?? null;
  const name =
    app.fields.find((f) => f.type === "string" && /^(full_)?name$|^(customer|client|contact)_?name$/i.test(f.slug)) ??
    app.fields.find((f) => f.type === "string" && f !== email && /name/i.test(f.label)) ??
    null;
  const phone = app.fields.find((f) => f.widget === "phone") ?? null;
  // Workflow fields (a board's columns, statuses, stages) describe the record, not the person.
  const groupBy = app.view.type === "kanban" ? app.view.groupBy : null;
  const workflow = (f: FieldDef) => f.slug === groupBy || /(^|_)(status|stage|state)$/i.test(f.slug);
  // Short, descriptive values are useful on the customer (size, preferences); long text and dates aren't.
  const details = app.fields.filter(
    (f) => f !== email && f !== name && f !== phone && !workflow(f) && (f.type === "string" || f.type === "select" || f.type === "integer" || f.type === "number" || f.type === "boolean") && !f.widget,
  );
  return { email, name, phone, details };
}

export interface AddToCustomersResult {
  added: number; // new customers
  updated: number; // existing customers matched by email
  skipped: number; // records without an email
  failed: { id: string; reason: string }[];
}

export async function addToCustomers(
  deps: { commerce: CommerceProvider; apps: AppsRepo },
  slug: string,
  records: AppRecord[],
  opts: { marketingOptIn?: (record: AppRecord) => boolean } = {},
): Promise<AddToCustomersResult> {
  const app = await deps.apps.get(slug);
  if (!app) throw new Error(`No app called "${slug}"`);
  const fields = customerFields(app);
  if (!fields.email) throw new Error(`${app.label} has no email field, so its records can't become customers`);
  const result: AddToCustomersResult = { added: 0, updated: 0, skipped: 0, failed: [] };
  for (const record of records) {
    const email = record.values[fields.email.slug];
    if (typeof email !== "string" || !email.includes("@")) {
      result.skipped++;
      continue;
    }
    const details: Record<string, string> = {};
    for (const f of fields.details) {
      const v = record.values[f.slug];
      if (v !== null && v !== undefined && v !== "") details[f.slug] = typeof v === "boolean" ? (v ? "yes" : "no") : String(v);
    }
    try {
      const { customer, created } = await deps.commerce.upsertCustomer({
        email,
        name: fields.name ? (record.values[fields.name.slug] as string | null) : null,
        phone: fields.phone ? (record.values[fields.phone.slug] as string | null) : null,
        source: app.label,
        marketingOptIn: opts.marketingOptIn?.(record) ?? false,
        details,
      });
      if (record.customerId !== customer.id) await deps.apps.linkCustomer(slug, record.id, customer.id);
      if (created) result.added++;
      else result.updated++;
    } catch (err) {
      result.failed.push({ id: record.id, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return result;
}
