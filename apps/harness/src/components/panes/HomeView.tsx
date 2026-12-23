import { money } from "../../lib/client.ts";
import type { Section } from "./Menu.tsx";
import { StripeSetup } from "./Setup.tsx";
import { useFetch } from "./useFetch.ts";

interface Overview {
  stripeConfigured: boolean;
  unread: number;
  productCount?: number;
  ordersToday?: number;
  revenueToday?: number;
  currency?: string;
  error?: string;
}

export function HomeView(props: { storeName: string; version: number; onNavigate: (s: Section) => void }) {
  const { data, error } = useFetch<Overview>("/api/overview", [props.version]);
  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  return (
    <>
      <header className="view-header">
        <div>
          <h1>{props.storeName}</h1>
          <p className="muted">{today}</p>
        </div>
        <button className="primary" onClick={() => props.onNavigate("website")}>
          View site
        </button>
      </header>

      {(error || data?.error) && <p className="notice">{error ?? data?.error}</p>}

      {data && !data.stripeConfigured && <StripeSetup />}

      {data?.stripeConfigured && (
        <div className="tiles">
          <button className="tile accent" onClick={() => props.onNavigate("orders")}>
            <span className="tile-label">Sales today</span>
            <span className="tile-value">{money(data.revenueToday ?? 0, data.currency)}</span>
            <span className="tile-sub">
              {data.ordersToday ?? 0} {data.ordersToday === 1 ? "order" : "orders"}
            </span>
          </button>
          <button className="tile" onClick={() => props.onNavigate("orders")}>
            <span className="tile-label">New orders</span>
            <span className="tile-value">{data.unread}</span>
            <span className="tile-sub">since you last looked</span>
          </button>
          <button className="tile" onClick={() => props.onNavigate("products")}>
            <span className="tile-label">Products</span>
            <span className="tile-value">{data.productCount ?? 0}</span>
            <span className="tile-sub">for sale</span>
          </button>
        </div>
      )}
    </>
  );
}
