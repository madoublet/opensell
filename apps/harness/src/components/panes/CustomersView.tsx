import { useEffect, useRef, useState } from "react";
import type { AppRecord, Customer, Order, Subscription } from "@opensell/data";
import { api, money } from "../../lib/client.ts";
import { Icon } from "../icons.tsx";
import { StripeSetup } from "./Setup.tsx";

/** One person: Stripe customer records sharing an email, combined (see lib/customers.ts). */
interface Row {
  key: string;
  email: string | null;
  name: string | null;
  ids: string[];
  source: string | null;
  marketingOptIn: boolean;
  joined: string;
  totals: { orders: number; spent: number; currency: string | null };
}

/** Merges a further page into the list: the same person can span pages. */
function mergePeople(rows: Row[], more: Row[]): Row[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  for (const p of more) {
    const r = byKey.get(p.key);
    if (!r) {
      byKey.set(p.key, p);
      continue;
    }
    byKey.set(p.key, {
      ...r,
      name: r.name ?? p.name,
      ids: [...r.ids, ...p.ids],
      source: r.source ?? p.source,
      marketingOptIn: r.marketingOptIn || p.marketingOptIn,
      joined: p.joined < r.joined ? p.joined : r.joined,
      totals: { orders: r.totals.orders + p.totals.orders, spent: r.totals.spent + p.totals.spent, currency: r.totals.currency ?? p.totals.currency },
    });
  }
  return [...byKey.values()];
}

interface Detail {
  customer: Omit<Customer, "createdAt"> & { createdAt: string };
  orders: (Omit<Order, "createdAt"> & { createdAt: string })[];
  subscriptions: (Omit<Subscription, "currentPeriodEnd"> & { currentPeriodEnd: string | null })[];
  records: { app: { slug: string; label: string; labelSingular: string }; record: AppRecord }[];
  stripeRecords: { id: string; createdAt: string; dashboardUrl: string; source: string | null }[];
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** The store's customers, live from Stripe: buyers from checkout plus everyone added from apps and website forms. */
export function CustomersView({ version }: { version: number }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [lastId, setLastId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api<{ configured: boolean; people: Row[]; hasMore: boolean; lastId: string | null }>(`/api/customers${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`)
        .then((d) => {
          if (!live) return;
          setConfigured(d.configured);
          setRows(d.people);
          setLastId(d.lastId);
          setHasMore(d.hasMore && !query.trim());
          setError(null);
        })
        .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    }, query ? 250 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, version]);

  async function more() {
    if (!rows || !lastId) return;
    setLoadingMore(true);
    try {
      const d = await api<{ people: Row[]; hasMore: boolean; lastId: string | null }>(`/api/customers?after=${lastId}`);
      setRows(mergePeople(rows, d.people));
      setLastId(d.lastId);
      setHasMore(d.hasMore);
    } finally {
      setLoadingMore(false);
    }
  }

  if (!configured) return <StripeSetup />;
  const optedIn = rows?.filter((r) => r.marketingOptIn).length ?? 0;

  return (
    <>
      <header className="view-header">
        <div>
          <h1>Customers</h1>
          <p className="muted">
            Everyone who's bought from you or signed up through your website{rows ? ` · ${optedIn} of these agreed to marketing email` : ""}
          </p>
        </div>
      </header>
      <div className="search-field">
        <Icon name="search" size={16} />
        <input type="search" placeholder="Search by name or email (3+ letters)" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search customers" />
      </div>
      {error && <p className="notice">{error}</p>}
      {rows && rows.length === 0 && (
        <div className="card empty">
          <h3>{query ? "No matches" : "No customers yet"}</h3>
          <p>{query ? "Try part of a name or the full email address." : "Customers appear here when someone checks out or signs up through a form on your website."}</p>
        </div>
      )}
      {rows && rows.length > 0 && (
        <div className="card table-wrap">
          <table className="table customers-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Came from</th>
                <th>Marketing</th>
                <th className="num">Orders</th>
                <th className="num">Spent</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.key} onClick={() => setOpen(c.ids[0]!)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setOpen(c.ids[0]!)}>
                  <td>
                    <strong>{c.name || c.email || "Unnamed"}</strong>
                    {c.name && c.email && <span className="row-sub">{c.email}</span>}
                    {c.ids.length > 1 && <span className="row-sub">{c.ids.length} Stripe records combined</span>}
                  </td>
                  <td>{c.source ?? (c.totals.orders ? "Checkout" : "—")}</td>
                  <td>{c.marketingOptIn ? <span className="pill pill--good">Subscribed</span> : <span className="row-sub">No</span>}</td>
                  <td className="num">{c.totals.orders || "—"}</td>
                  <td className="num">{c.totals.orders ? money(c.totals.spent, c.totals.currency) : "—"}</td>
                  <td>{day(c.joined)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hasMore && (
        <button className="primary load-more" onClick={more} disabled={loadingMore}>
          {loadingMore ? "Loading…" : "Show more"}
        </button>
      )}
      {open && <CustomerSheet id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function CustomerSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
    api<Detail>(`/api/customers/${id}`)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  const c = data?.customer;
  return (
    <dialog ref={dialog} className="sheet" onClose={onClose}>
      <header className="sheet-head">
        <h2>{c ? c.name || c.email || "Customer" : "Customer"}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
          <Icon name="close" />
        </button>
      </header>
      <div className="sheet-body customer-sheet">
        {error && <p className="notice">{error}</p>}
        {!data && !error && <p className="muted">Loading…</p>}
        {c && data && (
          <>
            <dl className="facts">
              {c.email && (
                <>
                  <dt>Email</dt>
                  <dd>{c.email}</dd>
                </>
              )}
              {c.phone && (
                <>
                  <dt>Phone</dt>
                  <dd>{c.phone}</dd>
                </>
              )}
              <dt>Came from</dt>
              <dd>{c.source ?? (data.orders.length ? "Checkout" : "—")}</dd>
              <dt>Marketing email</dt>
              <dd>{c.marketingOptIn ? `Agreed${c.marketingOptInAt ? ` on ${day(c.marketingOptInAt)}` : ""}` : "Not agreed"}</dd>
              <dt>Customer since</dt>
              <dd>{day(c.createdAt)}</dd>
              {Object.entries(c.details).map(([k, v]) => (
                <span key={k} className="facts__pair">
                  <dt>{k.replace(/_/g, " ").replace(/^\w/, (m) => m.toUpperCase())}</dt>
                  <dd>{v}</dd>
                </span>
              ))}
            </dl>

            <h3>Orders</h3>
            {data.orders.length === 0 ? (
              <p className="muted">No orders yet.</p>
            ) : (
              <ul className="mini-list">
                {data.orders.map((o) => (
                  <li key={o.id}>
                    <a href={o.dashboardUrl} target="_blank" rel="noreferrer">
                      {o.lineItems.map((li) => `${li.quantity} × ${li.description}`).join(", ") || "Order"}
                    </a>
                    <span className="row-sub">
                      {day(o.createdAt)} · {money(o.amountTotal, o.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {data.subscriptions.length > 0 && (
              <>
                <h3>Subscriptions</h3>
                <ul className="mini-list">
                  {data.subscriptions.map((s) => (
                    <li key={s.id}>
                      <a href={s.dashboardUrl} target="_blank" rel="noreferrer">
                        {s.description}
                      </a>
                      <span className="row-sub">
                        {s.status} · {money(s.amount, s.currency)}
                        {s.interval ? ` / ${s.interval}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {data.records.length > 0 && (
              <>
                <h3>In your apps</h3>
                <ul className="mini-list">
                  {data.records.map(({ app, record }) => (
                    <li key={record.id}>
                      <a href={`#app:${app.slug}`} onClick={() => dialog.current?.close()}>
                        {app.labelSingular.replace(/^\w/, (m) => m.toUpperCase())}
                      </a>
                      <span className="row-sub">
                        {day(record.createdAt)}
                        {record.archivedAt ? " · archived" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {data.stripeRecords.length > 1 ? (
              <>
                <h3>Stripe records</h3>
                <p className="muted">
                  Stripe made a separate customer for each checkout. Open Sell shows them together here; Stripe can't merge them.
                </p>
                <ul className="mini-list">
                  {data.stripeRecords.map((r) => (
                    <li key={r.id}>
                      <a href={r.dashboardUrl} target="_blank" rel="noreferrer">
                        {r.id} <Icon name="external" size={12} />
                      </a>
                      <span className="row-sub">
                        {day(r.createdAt)}
                        {r.source ? ` · ${r.source}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <a className="link-button small" href={c.dashboardUrl} target="_blank" rel="noreferrer">
                Open in Stripe <Icon name="external" size={14} />
              </a>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
