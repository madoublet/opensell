import { useState } from "react";
import type { Product } from "@storerig/data";
import { api, money } from "../../lib/client.ts";
import { Icon } from "../icons.tsx";
import { ProductForm } from "./ProductForm.tsx";
import { StripeSetup } from "./Setup.tsx";
import { useFetch } from "./useFetch.ts";

export function priceLabel(p: Pick<Product, "unitAmount" | "currency" | "interval">): string | null {
  if (p.unitAmount == null) return null;
  return money(p.unitAmount, p.currency) + (p.interval ? ` / ${p.interval}` : "");
}

/** The store's catalog, read live from Stripe (the system of record). */
export function ProductsView({ version, onChange }: { version: number; onChange: () => void }) {
  const [local, setLocal] = useState(0);
  const { data, error } = useFetch<{ stripeConfigured: boolean; products: Product[]; error?: string }>("/api/products", [version, local]);
  const [editing, setEditing] = useState<Product | null | undefined>(undefined); // undefined = closed, null = new
  const [linking, setLinking] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  const refresh = () => {
    setLocal((n) => n + 1);
    onChange();
  };

  async function makeLink(p: Product) {
    setLinking(p.id);
    setRowError(null);
    try {
      const { url } = await api<{ url: string }>(`/api/products/${p.id}/link`, { method: "POST" });
      window.open(url, "_blank", "noopener");
      refresh();
    } catch (err) {
      setRowError({ id: p.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setLinking(null);
    }
  }

  const products = data?.products ?? [];
  const unpriced = products.filter((p) => p.unitAmount == null).length;

  return (
    <>
      <header className="view-header">
        <div>
          <h1>Products</h1>
          <p className="muted">
            {data?.stripeConfigured
              ? `${products.length} for sale${unpriced ? ` · ${unpriced} without a price` : ""} · synced with Stripe`
              : "Synced with Stripe"}
          </p>
        </div>
        {data?.stripeConfigured && (
          <button className="primary" onClick={() => setEditing(null)}>
            <Icon name="plus" size={16} /> Add product
          </button>
        )}
      </header>

      {(error || data?.error) && <p className="notice">{error ?? data?.error}</p>}
      {data && !data.stripeConfigured && <StripeSetup />}
      {data?.stripeConfigured && products.length === 0 && !data.error && (
        <div className="card empty">
          <h3>No products yet</h3>
          <p>Add one here, or tell the assistant what you sell, e.g. “Add a $25 gift card.”</p>
        </div>
      )}

      {products.length > 0 && (
        <ul className="card list products">
          {products.map((p) => {
            const price = priceLabel(p);
            return (
              <li key={p.id} className="product-row">
                <button className="product-main" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                  {p.images[0] ? (
                    <img className="thumb" src={p.images[0]} alt="" loading="lazy" />
                  ) : (
                    <span className="thumb placeholder" aria-hidden="true">
                      <Icon name="box" />
                    </span>
                  )}
                  <span className="row-main">
                    <span className="row-title">{p.name}</span>
                    {p.description && <span className="row-sub clamp">{p.description}</span>}
                    {rowError?.id === p.id && <span className="row-sub warn">{rowError.message}</span>}
                  </span>
                </button>
                <span className="row-side">
                  {price ? <span className="row-amount">{price}</span> : <span className="pill warn">No price</span>}
                  <span className="row-links">
                    {p.checkoutUrl ? (
                      <a className="link" href={p.checkoutUrl} target="_blank" rel="noreferrer">
                        Checkout <Icon name="external" size={13} />
                      </a>
                    ) : (
                      price && (
                        <button className="link-button small" onClick={() => makeLink(p)} disabled={linking === p.id}>
                          {linking === p.id ? "Creating…" : "Create checkout link"}
                        </button>
                      )
                    )}
                    <a className="link muted-link" href={p.dashboardUrl} target="_blank" rel="noreferrer">
                      Stripe <Icon name="external" size={13} />
                    </a>
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {editing !== undefined && (
        <ProductForm
          key={editing?.id ?? "new"}
          product={editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            refresh();
          }}
        />
      )}
    </>
  );
}
