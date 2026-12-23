import { useEffect, useState } from "react";
import type { Order } from "@storerig/data";
import { api, money } from "../../lib/client.ts";
import { Icon } from "../icons.tsx";
import { StripeSetup } from "./Setup.tsx";

type Row = Omit<Order, "createdAt"> & { createdAt: string; isNew: boolean };

interface Summary {
  currency: string;
  today: { count: number; revenue: number };
  last30: { count: number; revenue: number; capped: boolean };
}

interface Page {
  stripeConfigured: boolean;
  orders: Row[];
  next: string | null;
  summary: Summary | null;
  error?: string;
}

const statusLabel: Record<string, string> = { paid: "Paid", unpaid: "Awaiting payment", no_payment_required: "Free" };

function when(iso: string) {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return today
    ? `Today, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

/** Orders, live from Stripe. Opening the view clears the "new orders" badge. */
export function OrdersView({ version, onSeen }: { version: number; onSeen: () => void }) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let live = true;
    api<Page>("/api/orders")
      .then((p) => {
        if (!live) return;
        setPage(p);
        setError(null);
        if (p.orders.some((o) => o.isNew)) api("/api/orders/seen", { method: "POST" }).then(onSeen, () => {});
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [version, onSeen]);

  async function more() {
    if (!page?.next) return;
    setLoadingMore(true);
    try {
      const p = await api<Page>(`/api/orders?after=${encodeURIComponent(page.next)}`);
      setPage({ ...page, orders: [...page.orders, ...p.orders], next: p.next });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  }

  const s = page?.summary;
  return (
    <>
      <header className="view-header">
        <div>
          <h1>Orders</h1>
          <p className="muted">Live from Stripe</p>
        </div>
      </header>

      {(error || page?.error) && <p className="notice">{error ?? page?.error}</p>}
      {page && !page.stripeConfigured && <StripeSetup />}

      {s && (
        <div className="tiles">
          <div className="tile accent">
            <span className="tile-label">Today</span>
            <span className="tile-value">{money(s.today.revenue, s.currency)}</span>
            <span className="tile-sub">
              {s.today.count} {s.today.count === 1 ? "order" : "orders"}
            </span>
          </div>
          <div className="tile">
            <span className="tile-label">Last 30 days</span>
            <span className="tile-value">
              {money(s.last30.revenue, s.currency)}
              {s.last30.capped && "+"}
            </span>
            <span className="tile-sub">
              {s.last30.count}
              {s.last30.capped && "+"} paid orders
            </span>
          </div>
        </div>
      )}

      {page?.stripeConfigured && page.orders.length === 0 && !page.error && (
        <div className="card empty">
          <h3>No orders yet</h3>
          <p>Orders appear here as soon as a customer pays through your site's cart or a checkout link.</p>
        </div>
      )}

      {page && page.orders.length > 0 && (
        <>
          <ul className="card list orders">
            {page.orders.map((o) => (
              <li key={o.id} className={`order-row${o.isNew ? " is-new" : ""}`}>
                <div className="order-main">
                  <span className="row-title">
                    {o.isNew && <span className="pill new">New</span>}
                    {o.customerName ?? o.customerEmail ?? "Guest customer"}
                  </span>
                  {o.customerName && o.customerEmail && <span className="row-sub">{o.customerEmail}</span>}
                  <span className="row-sub order-items">
                    {o.lineItems.length
                      ? o.lineItems.map((li) => (li.quantity > 1 ? `${li.quantity} × ${li.description}` : li.description)).join(", ")
                      : "No items"}
                  </span>
                </div>
                <div className="row-side">
                  <span className="row-amount">{money(o.amountTotal, o.currency)}</span>
                  <span className={`pill ${o.paymentStatus === "paid" ? "ok" : "warn"}`}>
                    {statusLabel[o.paymentStatus] ?? o.paymentStatus}
                    {o.mode === "subscription" && " · subscription"}
                  </span>
                  <span className="row-links">
                    <span className="row-sub">{when(o.createdAt)}</span>
                    <a className="link muted-link" href={o.dashboardUrl} target="_blank" rel="noreferrer">
                      Stripe <Icon name="external" size={13} />
                    </a>
                  </span>
                </div>
              </li>
            ))}
          </ul>
          {page.next && (
            <button className="primary load-more" onClick={more} disabled={loadingMore}>
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </>
  );
}
