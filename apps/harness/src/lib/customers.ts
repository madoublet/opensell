import type { Customer } from "@opensell/data";

export interface Totals {
  orders: number;
  spent: number;
  currency: string | null;
}

/** One person: every Stripe customer record that shares an email, combined. */
export interface Person {
  key: string; // lowercased email, or the record id when there's no email
  email: string | null;
  name: string | null;
  ids: string[]; // their Stripe customer records, newest first
  source: string | null; // where Open Sell first saw them (e.g. "Registrations"), else null
  marketingOptIn: boolean; // agreed on any record
  joined: string; // earliest record
  totals: Totals;
}

/**
 * Stripe doesn't treat email as unique (checkout creates a customer per purchase), so the
 * Customers list groups records by email. Names come from the newest record that has one.
 */
export function groupCustomers(customers: Customer[], totalsById: Map<string, Totals>): Person[] {
  const groups = new Map<string, Customer[]>();
  for (const c of customers) {
    const key = c.email?.trim().toLowerCase() || c.id;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.entries()].map(([key, records]) => {
    const newestFirst = [...records].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const totals: Totals = { orders: 0, spent: 0, currency: null };
    for (const r of records) {
      const t = totalsById.get(r.id);
      if (!t) continue;
      totals.orders += t.orders;
      totals.spent += t.spent;
      totals.currency ??= t.currency;
    }
    return {
      key,
      email: newestFirst.find((r) => r.email)?.email?.toLowerCase() ?? null,
      name: newestFirst.find((r) => r.name)?.name ?? null,
      ids: newestFirst.map((r) => r.id),
      source: newestFirst.find((r) => r.source)?.source ?? null,
      marketingOptIn: records.some((r) => r.marketingOptIn),
      joined: newestFirst[newestFirst.length - 1]!.createdAt.toISOString(),
      totals,
    };
  });
}
