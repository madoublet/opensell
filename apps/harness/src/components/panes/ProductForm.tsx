import { useEffect, useMemo, useRef, useState } from "react";
import type { Product, ProductOption } from "@opensell/data";
import { api } from "../../lib/client.ts";
import { Icon } from "../icons.tsx";

// Stripe's limits (same as MAX_PRODUCT_IMAGES / MAX_PRODUCT_FEATURES in @opensell/data, which is
// server code: browser components may only import its types).
const MAX_PRODUCT_IMAGES = 8;
const MAX_PRODUCT_FEATURES = 15;

/** A variant row in the editor: one combination of option values, its price and whether it's sold. */
interface VariantDraft {
  key: string;
  options: Record<string, string>;
  price: string; // in major units, as typed
  image: string | null;
  sell: boolean;
  stock: string; // units on hand, as typed ("" = not counted yet)
}

const keyOf = (options: ProductOption[], choice: Record<string, string>) =>
  options.map((o) => choice[o.name] ?? "").join(" / ");

function combinations(options: ProductOption[]): Record<string, string>[] {
  return options.reduce<Record<string, string>[]>(
    (acc, o) =>
      acc.flatMap((c) => o.values.map((v) => ({ ...c, [o.name]: v }))),
    [{}],
  );
}

const toMajor = (minor: number | null | undefined) =>
  minor == null ? "" : (minor / 100).toFixed(2);
const toMinor = (major: string) => Math.round(Number(major) * 100);

/**
 * Add/edit page for a Stripe product (shown in place of the product list): photos, price and billing, features, shipping and
 * variants (options like Size and Color; each sold combination is its own Stripe price).
 * `product` null means a new product.
 */
export function ProductForm(props: {
  product: Product | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { product } = props;
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(toMajor(product?.unitAmount));
  const [billing, setBilling] = useState<string>(
    product?.interval ?? "one_time",
  );
  const [images, setImages] = useState<string[]>(product?.images ?? []);
  const [features, setFeatures] = useState<string[]>(product?.features ?? []);
  const [shippable, setShippable] = useState<boolean>(
    product?.shippable ?? true,
  );
  const [trackInventory, setTrackInventory] = useState<boolean>(
    product?.trackInventory ?? false,
  );
  const [stock, setStock] = useState(
    product?.stock != null ? String(product.stock) : "",
  );
  const [options, setOptions] = useState<{ name: string; values: string }[]>(
    product?.options.map((o) => ({
      name: o.name,
      values: o.values.join(", "),
    })) ?? [],
  );
  // Prices and photos people set per variant survive edits to the options.
  const [variantEdits, setVariantEdits] = useState<
    Record<string, Partial<VariantDraft>>
  >(() =>
    Object.fromEntries(
      (product?.variants ?? []).map((v) => [
        keyOf(product!.options, v.options),
        {
          price: toMajor(v.unitAmount),
          image: v.image,
          sell: true,
          stock: v.stock != null ? String(v.stock) : "",
        },
      ]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);

  useEffect(() => {
    document.querySelector(".view")?.scrollTo({ top: 0 });
  }, []);

  const parsedOptions: ProductOption[] = useMemo(
    () =>
      options
        .map((o) => ({
          name: o.name.trim(),
          values: [
            ...new Set(
              o.values
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean),
            ),
          ],
        }))
        .filter((o) => o.name && o.values.length),
    [options],
  );
  const hasOptions = options.length > 0;
  const variants: VariantDraft[] = useMemo(() => {
    if (!parsedOptions.length) return [];
    const isNewCombination = (key: string) =>
      product !== null && product.options.length > 0 && !(key in variantEdits);
    return combinations(parsedOptions).map((choice) => {
      const key = keyOf(parsedOptions, choice);
      const edit = variantEdits[key] ?? {};
      // On an existing product, combinations it didn't sell before start switched off.
      return {
        key,
        options: choice,
        price: edit.price ?? price,
        image: edit.image ?? null,
        sell: edit.sell ?? !isNewCombination(key),
        stock: edit.stock ?? "",
      };
    });
  }, [parsedOptions, variantEdits, price, product]);
  const setVariant = (key: string, patch: Partial<VariantDraft>) =>
    setVariantEdits((all) => ({ ...all, [key]: { ...all[key], ...patch } }));

  async function upload(files: FileList) {
    const room = MAX_PRODUCT_IMAGES - images.length;
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > room)
      setNotice(`Stripe allows up to ${MAX_PRODUCT_IMAGES} photos per product`);
    setUploading((n) => n + list.length);
    for (const file of list) {
      try {
        const form = new FormData();
        form.set("file", file);
        const res = await fetch("/api/products/images", {
          method: "POST",
          body: form,
        });
        const body = (await res.json()) as {
          url?: string;
          warning?: string;
          error?: string;
        };
        if (!res.ok || !body.url)
          throw new Error(body.error ?? "Upload failed");
        setImages((all) => [...all, body.url!].slice(0, MAX_PRODUCT_IMAGES));
        if (body.warning) setNotice(body.warning);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  const move = (i: number, by: number) =>
    setImages((all) => {
      const next = [...all];
      const j = i + by;
      if (j < 0 || j >= next.length) return all;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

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
    if (hasOptions && parsedOptions.length !== options.length)
      return setError(
        "Give every option a name and at least one value, or remove it",
      );
    const sold = variants.filter((v) => v.sell);
    if (hasOptions && sold.length === 0)
      return setError("Switch on at least one variant to sell");
    if (sold.some((v) => !(Number(v.price) >= 0) || v.price === ""))
      return setError("Give every variant you sell a price");
    const unitAmount = price === "" ? undefined : toMinor(price);
    const interval = billing === "one_time" ? null : billing;
    const cleanFeatures = features.map((f) => f.trim()).filter(Boolean);
    const stockOf = (raw: string) =>
      trackInventory && raw.trim() !== ""
        ? Math.max(0, Math.floor(Number(raw)))
        : null;
    const variantBody = sold.map((v) => ({
      options: v.options,
      unitAmount: toMinor(v.price),
      image: v.image,
      stock: stockOf(v.stock),
    }));

    if (!product) {
      return submit({
        name,
        description,
        unitAmount:
          unitAmount ?? (sold[0] ? toMinor(sold[0].price) : undefined),
        interval: interval ?? undefined,
        images,
        features: cleanFeatures,
        shippable,
        trackInventory,
        ...(hasOptions
          ? { options: parsedOptions, variants: variantBody }
          : { stock: stockOf(stock) }),
      });
    }
    // Only send what changed; new prices create new Stripe prices.
    const body: Record<string, unknown> = {};
    if (name !== product.name) body.name = name;
    if (description !== (product.description ?? ""))
      body.description = description;
    if (interval !== (product.interval ?? null)) body.interval = interval;
    if (JSON.stringify(images) !== JSON.stringify(product.images))
      body.images = images;
    if (JSON.stringify(cleanFeatures) !== JSON.stringify(product.features))
      body.features = cleanFeatures;
    if (shippable !== (product.shippable ?? true)) body.shippable = shippable;
    if (trackInventory !== product.trackInventory)
      body.trackInventory = trackInventory;
    if (
      !hasOptions &&
      stockOf(stock) !== (product.trackInventory ? product.stock : null)
    )
      body.stock = stockOf(stock);
    const before = JSON.stringify({
      options: product.options,
      variants: product.variants.map((v) => ({
        options: v.options,
        unitAmount: v.unitAmount,
        image: v.image,
        stock: product.trackInventory ? v.stock : null,
      })),
    });
    const after = JSON.stringify({
      options: hasOptions ? parsedOptions : [],
      variants: hasOptions ? variantBody : [],
    });
    if (before !== after && (hasOptions || product.options.length)) {
      body.options = hasOptions ? parsedOptions : [];
      body.variants = hasOptions ? variantBody : [];
      if (!hasOptions && unitAmount !== undefined) body.unitAmount = unitAmount;
    } else if (
      !hasOptions &&
      unitAmount !== undefined &&
      unitAmount !== product.unitAmount
    ) {
      body.unitAmount = unitAmount;
    }
    if (Object.keys(body).length === 0) return props.onSaved();
    return submit(body);
  }

  function archive() {
    if (
      product &&
      confirm(
        `Archive ${product.name}? It will no longer be for sale, but past orders are kept.`,
      )
    )
      void submit({ active: false });
  }

  const currency = (product?.currency ?? "usd").toUpperCase();
  return (
    <form className="product-page" onSubmit={save}>
      <header className="product-page__head">
        <button type="button" className="product-page__back" onClick={props.onClose} aria-label="Back to products" title="Back to products">
          <Icon name="back" size={18} />
        </button>
        <h1>{product ? product.name || "Edit product" : "New product"}</h1>
        {product && (
          <button
            type="button"
            className="danger"
            onClick={archive}
            disabled={busy}
          >
            Archive
          </button>
        )}
        <button
          type="submit"
          className="primary"
          disabled={busy || uploading > 0}
        >
          {busy ? "Saving…" : product ? "Save" : "Add product"}
        </button>
      </header>
      <div className="product-form">
        <div className="field">
          <label htmlFor="product-name">Name *</label>
          <input
            id="product-name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="product-description">Description</label>
          <textarea
            id="product-description"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <section className="form-section">
          <h3>
            Photos{" "}
            <span className="muted">
              {images.length} of {MAX_PRODUCT_IMAGES} · the first is the main
              photo
            </span>
          </h3>
          <div className="photo-grid">
            {images.map((src, i) => (
              <figure key={src} className="photo-tile">
                <img src={src} alt="" />
                {i === 0 && <span className="photo-tile__main">Main</span>}
                <div className="photo-tile__actions">
                  <button
                    type="button"
                    aria-label="Move earlier"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    aria-label="Remove photo"
                    onClick={() =>
                      setImages((all) => all.filter((x) => x !== src))
                    }
                  >
                    <Icon name="close" size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label="Move later"
                    disabled={i === images.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    ›
                  </button>
                </div>
              </figure>
            ))}
            {images.length < MAX_PRODUCT_IMAGES && (
              <button
                type="button"
                className="photo-add"
                onClick={() => fileInput.current?.click()}
                disabled={uploading > 0}
              >
                <Icon name="image" size={20} />
                <span>{uploading ? "Uploading…" : "Add photos"}</span>
              </button>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void upload(e.target.files);
              e.target.value = "";
            }}
          />
          <span className="hint">
            Or ask the assistant to generate product photos.
          </span>
        </section>

        <section className="form-section form-row">
          <div className="field">
            <label htmlFor="product-price">
              {hasOptions ? "Default price" : "Price"} ({currency})
              {billing !== "one_time" ? ` per ${billing}` : ""}
              {!product && !hasOptions && " *"}
            </label>
            <input
              id="product-price"
              type="number"
              step="0.01"
              min="0"
              inputMode="decimal"
              required={!product && !hasOptions}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="product-billing">Billing</label>
            <select
              id="product-billing"
              value={billing}
              onChange={(e) => setBilling(e.target.value)}
            >
              <option value="one_time">One-time payment</option>
              <option value="week">Subscription, weekly</option>
              <option value="month">Subscription, monthly</option>
              <option value="year">Subscription, yearly</option>
            </select>
          </div>
        </section>
        {product?.checkoutUrl && (
          <span className="hint">
            Existing checkout links keep the old price. Create a new link after
            changing it.
          </span>
        )}

        <section className="form-section">
          <div className="form-section__head">
            <h3>Variants</h3>
            {!hasOptions && options.length < 3 && (
              <button
                type="button"
                className="link-button small"
                onClick={() => setOptions([{ name: "Size", values: "" }])}
              >
                + Add options like size or colour
              </button>
            )}
          </div>
          {hasOptions && (
            <>
              <div className="option-rows">
                {options.map((o, i) => (
                  <div key={i} className="option-row">
                    <input
                      aria-label="Option name"
                      placeholder="Option, e.g. Size"
                      value={o.name}
                      onChange={(e) =>
                        setOptions((all) =>
                          all.map((x, j) =>
                            j === i ? { ...x, name: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <input
                      aria-label={`${o.name || "Option"} values`}
                      placeholder="Values, separated by commas, e.g. 9, 9.5, 10"
                      value={o.values}
                      onChange={(e) =>
                        setOptions((all) =>
                          all.map((x, j) =>
                            j === i ? { ...x, values: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Remove option"
                      onClick={() =>
                        setOptions((all) => all.filter((_, j) => j !== i))
                      }
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                ))}
              </div>
              {options.length < 3 && (
                <button
                  type="button"
                  className="link-button small"
                  onClick={() =>
                    setOptions((all) => [
                      ...all,
                      { name: all.length === 1 ? "Color" : "", values: "" },
                    ])
                  }
                >
                  + Add another option
                </button>
              )}
              {variants.length > 0 && (
                <div className="table-wrap variant-table">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Sell</th>
                        <th>Variant</th>
                        <th className="num">Price</th>
                        {trackInventory && <th className="num">Stock</th>}
                        {images.length > 0 && <th>Photo</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {variants.map((v) => (
                        <tr
                          key={v.key}
                          className={v.sell ? undefined : "is-off"}
                        >
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Sell ${v.key}`}
                              checked={v.sell}
                              onChange={(e) =>
                                setVariant(v.key, { sell: e.target.checked })
                              }
                            />
                          </td>
                          <td>{v.key}</td>
                          <td className="num">
                            <input
                              className="price-input"
                              type="number"
                              step="0.01"
                              min="0"
                              inputMode="decimal"
                              aria-label={`${v.key} price`}
                              value={v.price}
                              onChange={(e) =>
                                setVariant(v.key, { price: e.target.value })
                              }
                            />
                          </td>
                          {trackInventory && (
                            <td className="num">
                              <input
                                className="price-input stock-input"
                                type="number"
                                step="1"
                                min="0"
                                inputMode="numeric"
                                aria-label={`${v.key} stock`}
                                placeholder="—"
                                value={v.stock}
                                onChange={(e) =>
                                  setVariant(v.key, { stock: e.target.value })
                                }
                              />
                            </td>
                          )}
                          {images.length > 0 && (
                            <td>
                              <select
                                aria-label={`${v.key} photo`}
                                value={v.image ?? ""}
                                onChange={(e) =>
                                  setVariant(v.key, {
                                    image: e.target.value || null,
                                  })
                                }
                              >
                                <option value="">Main photo</option>
                                {images.map((src, i) => (
                                  <option key={src} value={src}>
                                    Photo {i + 1}
                                  </option>
                                ))}
                              </select>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <span className="hint">
                Each variant you sell becomes its own price in Stripe. Changing
                a variant's price creates a new Stripe price; the old one is
                kept for past orders.
              </span>
            </>
          )}
        </section>

        <section className="form-section">
          <h3>
            Features{" "}
            <span className="muted">
              short selling points on the product page
            </span>
          </h3>
          {features.map((f, i) => (
            <div key={i} className="option-row option-row--single">
              <input
                aria-label={`Feature ${i + 1}`}
                maxLength={80}
                placeholder="e.g. Recycled rubber sole"
                value={f}
                onChange={(e) =>
                  setFeatures((all) =>
                    all.map((x, j) => (j === i ? e.target.value : x)),
                  )
                }
              />
              <button
                type="button"
                className="icon-button"
                aria-label="Remove feature"
                onClick={() =>
                  setFeatures((all) => all.filter((_, j) => j !== i))
                }
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          ))}
          {features.length < MAX_PRODUCT_FEATURES && (
            <button
              type="button"
              className="link-button small"
              onClick={() => setFeatures((all) => [...all, ""])}
            >
              + Add a feature
            </button>
          )}
        </section>

        <section className="form-section">
          <label className="check">
            <input
              type="checkbox"
              checked={trackInventory}
              onChange={(e) => setTrackInventory(e.target.checked)}
            />
            Track inventory
          </label>
          {trackInventory && !hasOptions && (
            <div className="field stock-field">
              <label htmlFor="product-stock">In stock</label>
              <input
                id="product-stock"
                type="number"
                step="1"
                min="0"
                inputMode="numeric"
                value={stock}
                onChange={(e) => setStock(e.target.value)}
              />
            </div>
          )}
          {trackInventory && (
            <span className="hint">
              Stock is kept in Stripe
              {hasOptions ? " for each variant (the Stock column above)" : ""}.
              Orders reduce it automatically, and your site won't sell more than
              you have.
            </span>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={shippable}
              onChange={(e) => setShippable(e.target.checked)}
            />
            This is a physical product that ships
          </label>
        </section>

        {notice && <p className="hint">{notice}</p>}
        {error && <p className="notice">{error}</p>}
      </div>
    </form>
  );
}
