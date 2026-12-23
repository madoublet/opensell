import type { CommerceProvider, Order } from "../commerce/types.ts";
import type { InboxRepo, NewInboxItem } from "./repo.ts";

export function orderToInboxItem(source: string, order: Order): NewInboxItem {
  const who = order.customerName ?? order.customerEmail ?? "A customer";
  const what = order.lineItems.map((li) => (li.quantity > 1 ? `${li.quantity} × ${li.description}` : li.description));
  return {
    kind: "order",
    source,
    externalId: order.id,
    title: `New order from ${who}`,
    body: what.length ? what.join(", ") : null,
    amount: order.amountTotal,
    currency: order.currency,
    createdAt: order.createdAt.toISOString(),
  };
}

/**
 * Pulls recent orders from the commerce provider into the inbox. Idempotent, so
 * it is safe to run on every page load when webhooks can't reach a local instance.
 */
export async function syncOrders(commerce: CommerceProvider, inbox: InboxRepo): Promise<number> {
  const orders = await commerce.listOrders({ limit: 50 });
  let added = 0;
  for (const order of orders) {
    if (await inbox.add(orderToInboxItem(commerce.name, order))) added++;
  }
  return added;
}
