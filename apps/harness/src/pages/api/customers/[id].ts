import type { APIRoute } from "astro";
import { customerFields } from "@opensell/data";
import { errorMessage, getContext, json } from "../../../lib/server.ts";

/** One customer: their Stripe details, orders and subscriptions, plus their records in every app (matched by email). */
export const GET: APIRoute = async ({ params }) => {
  const { commerce, apps } = await getContext();
  if (!commerce) return json({ error: "Connect your payment provider to see customers" }, 400);
  try {
    const first = await commerce.getCustomer(params.id!);
    if (!first) return json({ error: "That customer doesn't exist any more" }, 404);
    // The person behind this record: every Stripe record with the same email, newest first.
    const records = first.email ? await commerce.listCustomersByEmail(first.email) : [first];
    records.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const ids = new Set(records.map((r) => r.id));
    // One request for orders (by email); subscriptions need one per record, a few at a time
    // so a person with dozens of records doesn't hit Stripe's rate limit.
    // Orders: by email (any record), plus recent orders linked to one of their records (older
    // checkouts may only carry the customer link). One request each.
    const [byEmail, recent] = await Promise.all([
      first.email ? commerce.listOrdersByEmail(first.email) : Promise.resolve([]),
      commerce.listOrders({ limit: 100 }),
    ]);
    const orders = [...new Map([...byEmail, ...recent.filter((o) => o.customerId && ids.has(o.customerId))].map((o) => [o.id, o])).values()].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const subscriptions = (await inBatches(records, 4, (r) => commerce.listCustomerSubscriptions(r.id))).flat();
    const customer = {
      ...first,
      name: records.find((r) => r.name)?.name ?? null,
      phone: records.find((r) => r.phone)?.phone ?? null,
      source: records.find((r) => r.source)?.source ?? null,
      marketingOptIn: records.some((r) => r.marketingOptIn),
      marketingOptInAt: records.find((r) => r.marketingOptInAt)?.marketingOptInAt ?? null,
      createdAt: records[records.length - 1]!.createdAt,
      details: Object.assign({}, ...[...records].reverse().map((r) => r.details)), // newest wins
    };
    const email = customer.email?.toLowerCase();
    const appRecords = [];
    for (const app of await apps.list()) {
      const { email: field } = customerFields(app);
      if (!field) continue;
      for (const record of await apps.listRecords(app.slug, { archived: "all", limit: 5000 })) {
        const value = record.values[field.slug];
        if ((record.customerId && ids.has(record.customerId)) || (email && typeof value === "string" && value.toLowerCase() === email)) {
          appRecords.push({ app: { slug: app.slug, label: app.label, labelSingular: app.labelSingular }, record });
        }
      }
    }
    const stripeRecords = records.map((r) => ({ id: r.id, createdAt: r.createdAt, dashboardUrl: r.dashboardUrl, source: r.source }));
    return json({ customer, orders, subscriptions, records: appRecords, stripeRecords });
  } catch (err) {
    return json({ error: errorMessage(err) }, 500);
  }
};

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}
