import { useEffect, useRef, useState } from "react";
import type { Product } from "@storerig/data";
import { api } from "../../lib/client.ts";
import { Icon } from "../icons.tsx";

/** Add/edit dialog for a Stripe product. `product` null means a new product. */
export function ProductForm(props: { product: Product | null; onClose: () => void; onSaved: () => void }) {
  const { product } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(product?.unitAmount != null ? (product.unitAmount / 100).toFixed(2) : "");
  const [billing, setBilling] = useState<string>(product?.interval ?? "one_time");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function submit(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await api(product ? `/api/products/${product.id}` : "/api/products", {
        method: product ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      props.onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const unitAmount = price === "" ? undefined : Math.round(Number(price) * 100);
    const interval = billing === "one_time" ? null : billing;
    if (!product) return submit({ name, description, unitAmount, interval: interval ?? undefined });
    // Only send what changed; a new price creates a new Stripe price.
    const body: Record<string, unknown> = {};
    if (name !== product.name) body.name = name;
    if (description !== (product.description ?? "")) body.description = description;
    if (unitAmount !== undefined && unitAmount !== product.unitAmount) body.unitAmount = unitAmount;
    if (interval !== (product.interval ?? null)) body.interval = interval;
    if (Object.keys(body).length === 0) return props.onSaved();
    return submit(body);
  }

  function archive() {
    if (product && confirm(`Archive ${product.name}? It will no longer be for sale, but past orders are kept.`)) {
      void submit({ active: false });
    }
  }

  const currency = (product?.currency ?? "usd").toUpperCase();
  return (
    <dialog ref={dialog} className="sheet" onClose={props.onClose}>
      <form onSubmit={save}>
        <header className="sheet-head">
          <h2>{product ? "Edit product" : "New product"}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet-body">
          <div className="field">
            <label htmlFor="product-name">Name *</label>
            <input id="product-name" required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="product-description">Description</label>
            <textarea id="product-description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="product-price">
              Price ({currency}){billing !== "one_time" ? ` per ${billing}` : ""}
              {!product && " *"}
            </label>
            <input
              id="product-price"
              type="number"
              step="0.01"
              min="0.01"
              inputMode="decimal"
              required={!product}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            {product?.checkoutUrl && <span className="hint">Existing checkout links keep the old price. Create a new link after changing it.</span>}
          </div>
          <div className="field">
            <label htmlFor="product-billing">Billing</label>
            <select id="product-billing" value={billing} onChange={(e) => setBilling(e.target.value)}>
              <option value="one_time">One-time payment</option>
              <option value="week">Subscription, weekly</option>
              <option value="month">Subscription, monthly</option>
              <option value="year">Subscription, yearly</option>
            </select>
          </div>
          {error && <p className="notice">{error}</p>}
        </div>
        <footer className="sheet-foot">
          {product && (
            <button type="button" className="danger" onClick={archive} disabled={busy}>
              Archive
            </button>
          )}
          <button type="submit" className="primary" disabled={busy}>
            {product ? "Save" : "Add product"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
