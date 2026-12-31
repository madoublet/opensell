import type { CommerceProvider } from "@opensell/data";

/**
 * Backstop for inventory: the live site lowers stock when Stripe tells it an order completed
 * (its webhook). In case a notification is missed (or the site isn't live yet), Open Sell
 * checks recent orders every minute and applies any that haven't been. Each order carries a
 * marker once applied, so the two never count an order twice.
 */
export function startStockSync(commerce: CommerceProvider, intervalMs = 60_000) {
  const g = globalThis as { __opensellStockSync?: ReturnType<typeof setInterval> };
  if (g.__opensellStockSync) clearInterval(g.__opensellStockSync);
  let since = new Date(Date.now() - 24 * 3600_000); // first run: the last day
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    const started = new Date();
    try {
      for (const order of await commerce.listOrders({ since, limit: 100 })) await commerce.applyOrderToStock(order.id);
      since = new Date(started.getTime() - 5 * 60_000); // overlap a little; applied orders are skipped
    } catch {
      // Stripe unreachable: try again next time from the same point.
    } finally {
      busy = false;
    }
  };
  g.__opensellStockSync = setInterval(() => void tick(), intervalMs);
  g.__opensellStockSync.unref?.();
  void tick();
}

/** Stops the backstop (Stripe was disconnected). */
export function stopStockSync() {
  const g = globalThis as { __opensellStockSync?: ReturnType<typeof setInterval> };
  if (g.__opensellStockSync) clearInterval(g.__opensellStockSync);
  g.__opensellStockSync = undefined;
}
