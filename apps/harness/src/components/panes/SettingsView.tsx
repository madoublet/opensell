import { useEffect, useState } from "react";
import type { BrandSettings, CartSettings } from "@opensell/data";
import { api } from "../../lib/client.ts";

interface Data {
  managed: boolean;
  store: {
    title: string | null;
    tagline: string | null;
    logo?: { url: string | null; alt: string } | null;
  };
  brand: BrandSettings | null;
  cart: CartSettings | null;
  theme: {
    id: string;
    name: string;
    preview: Record<string, string | number | boolean>;
  } | null;
}

type ColorKey = keyof BrandSettings["colors"];
const colorRows: {
  key: ColorKey;
  label: string;
  hint: string;
  preview: string;
}[] = [
  {
    key: "brand",
    label: "Buttons",
    hint: "Main buttons and key highlights",
    preview: "brand",
  },
  {
    key: "onBrand",
    label: "Button text",
    hint: "Text on buttons",
    preview: "onBrand",
  },
  {
    key: "accent",
    label: "Accent",
    hint: "Badges, progress bars, small marks",
    preview: "accent",
  },
  {
    key: "background",
    label: "Background",
    hint: "Page background",
    preview: "bg",
  },
  {
    key: "surface",
    label: "Surfaces",
    hint: "Cards and panels",
    preview: "surface",
  },
  { key: "text", label: "Text", hint: "Main text colour", preview: "text" },
];

/** Store settings, saved together with one button. Everything here can also be changed by asking the assistant. */
export function SettingsView({ onSaved }: { onSaved: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [tab, setTab] = useState("store");

  const load = async () => {
    const d = await api<Data>("/api/settings");
    setData(d);
    setDraft(toDraft(d));
  };
  useEffect(() => {
    load().catch((e) => setError(String(e)));
  }, []);

  const dirty =
    data && draft
      ? JSON.stringify(toDraft(data)) !== JSON.stringify(draft)
      : false;

  async function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!data || !draft) return;
    setError(null);
    setStatus("saving");
    try {
      const body: Record<string, unknown> = {
        store: { title: draft.title, tagline: draft.tagline },
      };
      if (data.brand)
        body.brand = { colors: draft.colors, radius: draft.radius };
      if (data.cart) {
        const { colors: _cartColors, ...cart } = draft.cart!;
        body.cart = {
          ...cart,
          freeShippingThreshold: draft.goalOn
            ? Math.round(Number(draft.goal) * 100)
            : null,
        };
      }
      await api("/api/settings", {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      await load();
      setStatus("saved");
      setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2500);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus("idle");
    }
  }

  const set = (patch: Partial<Draft>) =>
    setDraft((d) => (d ? { ...d, ...patch } : d));
  const sections = [
    { id: "store", label: "Store" },
    ...(data?.brand ? [{ id: "brand", label: "Brand" }] : []),
    ...(draft?.cart ? [{ id: "cart", label: "Cart" }] : []),
  ];

  return (
    <form className="settings-page" onSubmit={save}>
      <header className="view-header">
        <div>
          <h1>Settings</h1>
          <p className="muted">
            Your store's details, look and cart. You can also ask the assistant
            to change any of these.
          </p>
        </div>
      </header>
      {error && <p className="notice">{error}</p>}
      {data && draft && (
        <>
          <nav
            className="settings-tabs"
            role="tablist"
            aria-label="Settings sections"
          >
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={tab === s.id}
                className={tab === s.id ? "is-on" : ""}
                onClick={() => setTab(s.id)}
              >
                {s.label}
              </button>
            ))}
          </nav>
          <div className="settings">
            {tab === "store" && (
              <Section
                id="store"
                title="Store"
                description="Shown in your site's header and footer, and here in Open Sell."
              >
                <Row
                  label="Logo"
                  hint="Replaces the store name in your site's header. Ask the assistant to design one."
                >
                  <Logo data={data} onChange={() => load().then(onSaved)} />
                </Row>
                <Row label="Store name" htmlFor="set-title">
                  <input
                    id="set-title"
                    value={draft.title}
                    onChange={(e) => set({ title: e.target.value })}
                    required
                  />
                </Row>
                <Row
                  label="Tagline"
                  htmlFor="set-tagline"
                  hint="A short line about what you sell."
                >
                  <input
                    id="set-tagline"
                    value={draft.tagline}
                    onChange={(e) => set({ tagline: e.target.value })}
                  />
                </Row>
              </Section>
            )}
            {tab === "brand" && data.brand && (
              <BrandSection data={data} draft={draft} set={set} />
            )}
            {tab === "cart" && draft.cart && (
              <CartSection draft={draft} set={set} />
            )}
            {!data.managed && (
              <p className="muted">
                Brand and cart settings are available for the site Open Sell
                runs.
              </p>
            )}
          </div>
        </>
      )}
      {data && draft && (
        <div
          className={`settings-savebar${dirty ? " is-dirty" : ""}`}
          role="status"
        >
          <span className="settings-savebar__state">
            <span className="settings-savebar__dot" aria-hidden="true" />
            {status === "saved"
              ? "Saved"
              : dirty
                ? "Unsaved changes"
                : "All changes saved"}
          </span>
          {dirty && (
            <button
              type="button"
              className="link-button small"
              onClick={() => setDraft(toDraft(data))}
              disabled={status === "saving"}
            >
              Discard
            </button>
          )}
          <button
            type="submit"
            className="primary"
            disabled={!dirty || status === "saving"}
          >
            {status === "saving" ? "Saving…" : "Save changes"}
          </button>
        </div>
      )}
    </form>
  );
}

interface Draft {
  title: string;
  tagline: string;
  colors: BrandSettings["colors"];
  radius: number | null;
  cart: CartSettings | null;
  goalOn: boolean;
  goal: string;
}

function toDraft(d: Data): Draft {
  return {
    title: d.store.title ?? "",
    tagline: d.store.tagline ?? "",
    colors: d.brand?.colors ?? {
      brand: null,
      onBrand: null,
      accent: null,
      background: null,
      surface: null,
      text: null,
    },
    radius: d.brand?.radius ?? null,
    cart: d.cart,
    goalOn: d.cart?.freeShippingThreshold != null,
    goal: d.cart?.freeShippingThreshold
      ? String(d.cart.freeShippingThreshold / 100)
      : "100",
  };
}

function Section(props: {
  id: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section id={`set-${props.id}`} className="card settings-section">
      <div className="settings-section__head">
        <h2>{props.title}</h2>
        <p className="muted">{props.description}</p>
      </div>
      <div className="settings-section__body">{props.children}</div>
    </section>
  );
}

/** A label (and hint) on the left, its control on the right; stacks on narrow panes. */
function Row(props: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="set-row">
      <div className="set-row__label">
        {props.htmlFor ? (
          <label htmlFor={props.htmlFor}>{props.label}</label>
        ) : (
          <span>{props.label}</span>
        )}
        {props.hint && <p>{props.hint}</p>}
      </div>
      <div className="set-row__control">{props.children}</div>
    </div>
  );
}

function Switch(props: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="set-row set-row--switch">
      <span className="set-row__label">
        <span>{props.label}</span>
        {props.hint && <p>{props.hint}</p>}
      </span>
      <span className="switch">
        <input
          type="checkbox"
          role="switch"
          checked={props.checked}
          onChange={(e) => props.onChange(e.target.checked)}
        />
        <span aria-hidden="true" />
      </span>
    </label>
  );
}

/** Logo changes apply straight away (they're files, not form fields). Designing one is the assistant's job. */
function Logo({ data, onChange }: { data: Data; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const logo = data.store.logo;

  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await action();
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  const upload = (file: File) =>
    run("upload", async () => {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch("/api/settings/logo", {
        method: "POST",
        body: form,
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Upload failed");
    });

  return (
    <div className="logo-row">
      <div className="logo-preview">
        {logo?.url ? (
          <img src={logo.url} alt={logo.alt} />
        ) : (
          <span>{data.store.title || "Your store"}</span>
        )}
      </div>
      <div className="logo-buttons">
        <label className="primary file-button">
          {busy === "upload" ? "Uploading…" : logo ? "Replace" : "Upload"}
          <input
            type="file"
            accept="image/*"
            hidden
            disabled={busy !== null}
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
        </label>
        {logo && (
          <button
            type="button"
            className="link-button small"
            onClick={() =>
              run("remove", () =>
                api("/api/settings/logo", { method: "DELETE" }),
              )
            }
            disabled={busy !== null}
          >
            Remove
          </button>
        )}
      </div>
      {error && <span className="row-sub warn">{error}</span>}
    </div>
  );
}

const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

function BrandSection({
  data,
  draft,
  set,
}: {
  data: Data;
  draft: Draft;
  set: (p: Partial<Draft>) => void;
}) {
  const shown = (row: (typeof colorRows)[number]) =>
    draft.colors[row.key] ??
    String(data.theme?.preview[row.preview] ?? "#000000");
  const color = (key: ColorKey) => shown(colorRows.find((r) => r.key === key)!);
  const setColor = (key: ColorKey, value: string | null) =>
    set({ colors: { ...draft.colors, [key]: value } });
  const radius = draft.radius ?? Number(data.theme?.preview.radius ?? 14);
  return (
    <Section
      id="brand"
      title="Brand"
      description={`Colours and corners layered on your theme${data.theme ? ` (${data.theme.name})` : ""}. Anything left on the theme default follows the theme.`}
    >
      <div
        className="brand-preview"
        style={{ background: color("background"), color: color("text") }}
        aria-label="Preview"
      >
        <div
          className="brand-preview__card"
          style={{ background: color("surface"), borderRadius: radius }}
        >
          <span
            className="brand-preview__badge"
            style={{
              background: color("accent"),
              borderRadius: Math.min(radius, 99),
            }}
          >
            New
          </span>
          <strong>Everyday Runner</strong>
          <span className="brand-preview__price">$120</span>
          <span
            className="brand-preview__button"
            style={{
              background: color("brand"),
              color: color("onBrand"),
              borderRadius: Math.min(radius, 99),
            }}
          >
            Add to cart
          </span>
        </div>
        <p>A preview with your colours. Save to see them on your site.</p>
      </div>
      <div className="color-grid">
        {colorRows.map((row) => {
          const value = draft.colors[row.key];
          const hex = shown(row);
          return (
            <div key={row.key} className="color-tile">
              <label className="color-tile__swatch" style={{ background: hex }}>
                <input
                  type="color"
                  value={isHex(hex) ? hex : "#000000"}
                  onChange={(e) => setColor(row.key, e.target.value)}
                  aria-label={`${row.label} colour`}
                />
              </label>
              <div className="color-tile__text">
                <strong>{row.label}</strong>
                <span>{row.hint}</span>
              </div>
              <div className="color-tile__foot">
                <code>{hex.toUpperCase()}</code>
                {value ? (
                  <button
                    type="button"
                    className="link-button small"
                    onClick={() => setColor(row.key, null)}
                  >
                    Reset
                  </button>
                ) : (
                  <span className="color-tile__theme">Theme</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <Row
        label="Corner rounding"
        htmlFor="set-radius"
        hint={draft.radius === null ? "Following the theme." : undefined}
      >
        <div className="range-row">
          <input
            id="set-radius"
            type="range"
            min={0}
            max={32}
            value={radius}
            onChange={(e) => set({ radius: Number(e.target.value) })}
          />
          <span className="range-row__value">{radius}px</span>
          {draft.radius !== null && (
            <button
              type="button"
              className="link-button small"
              onClick={() => set({ radius: null })}
            >
              Reset
            </button>
          )}
        </div>
      </Row>
    </Section>
  );
}

function CartSection({
  draft,
  set,
}: {
  draft: Draft;
  set: (p: Partial<Draft>) => void;
}) {
  const c = draft.cart!;
  const setCart = <K extends keyof CartSettings>(k: K, v: CartSettings[K]) =>
    set({ cart: { ...c, [k]: v } });
  return (
    <Section
      id="cart"
      title="Cart"
      description="The bag that slides out on your site."
    >
      <Switch
        label="Free-shipping goal"
        hint="Shows shoppers how close they are. Apply the actual free shipping in your Stripe shipping rates."
        checked={draft.goalOn}
        onChange={(v) => set({ goalOn: v })}
      />
      {draft.goalOn && (
        <div className="set-sub">
          <Row label="Free shipping over" htmlFor="set-goal">
            <div className="money-input">
              <span>$</span>
              <input
                id="set-goal"
                type="number"
                min="1"
                step="1"
                value={draft.goal}
                onChange={(e) => set({ goal: e.target.value })}
              />
            </div>
          </Row>
          <Row
            label="While short of it"
            htmlFor="set-goal-msg"
            hint="{amount} is what's left to spend, {threshold} the goal."
          >
            <input
              id="set-goal-msg"
              value={c.freeShippingMessage}
              onChange={(e) => setCart("freeShippingMessage", e.target.value)}
            />
          </Row>
          <Row label="Once reached" htmlFor="set-goal-done">
            <input
              id="set-goal-done"
              value={c.freeShippingReachedMessage}
              onChange={(e) =>
                setCart("freeShippingReachedMessage", e.target.value)
              }
            />
          </Row>
        </div>
      )}
      <Row label="Cart title" htmlFor="set-cart-title">
        <input
          id="set-cart-title"
          value={c.title}
          onChange={(e) => setCart("title", e.target.value)}
        />
      </Row>
      <Row label="Checkout button" htmlFor="set-checkout">
        <input
          id="set-checkout"
          value={c.checkoutLabel}
          onChange={(e) => setCart("checkoutLabel", e.target.value)}
        />
      </Row>
      <Row
        label="Small print"
        htmlFor="set-note"
        hint="Under the checkout button."
      >
        <input
          id="set-note"
          value={c.note}
          onChange={(e) => setCart("note", e.target.value)}
        />
      </Row>
      <Row label="Slides in from">
        <div className="segmented" role="radiogroup">
          {(["left", "right"] as const).map((side) => (
            <button
              key={side}
              type="button"
              role="radio"
              aria-checked={c.side === side}
              className={c.side === side ? "is-on" : ""}
              onClick={() => setCart("side", side)}
            >
              {side === "left" ? "Left" : "Right"}
            </button>
          ))}
        </div>
      </Row>
      <Switch
        label="Open when something is added"
        checked={c.openOnAdd}
        onChange={(v) => setCart("openOnAdd", v)}
      />
      <Switch
        label="Product photos"
        checked={c.showThumbnails}
        onChange={(v) => setCart("showThumbnails", v)}
      />
      <Switch
        label="Quantity buttons"
        checked={c.showQuantityControls}
        onChange={(v) => setCart("showQuantityControls", v)}
      />
    </Section>
  );
}
