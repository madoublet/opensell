import { useEffect, useState } from "react";
import type { BrandSettings, CartSettings } from "@storerig/data";
import { api } from "../../lib/client.ts";

interface Data {
  managed: boolean;
  store: { title: string | null; tagline: string | null; logo?: { url: string | null; alt: string } | null };
  brand: BrandSettings | null;
  cart: CartSettings | null;
  theme: { id: string; name: string; preview: Record<string, string | number | boolean> } | null;
}

type ColorKey = keyof BrandSettings["colors"];
const colorRows: { key: ColorKey; label: string; hint: string; preview: string }[] = [
  { key: "brand", label: "Buttons", hint: "Main buttons and key highlights", preview: "brand" },
  { key: "onBrand", label: "Button text", hint: "Text on buttons", preview: "onBrand" },
  { key: "accent", label: "Accent", hint: "Badges, progress bars, small marks", preview: "accent" },
  { key: "background", label: "Background", hint: "Page background", preview: "bg" },
  { key: "surface", label: "Surfaces", hint: "Cards and panels", preview: "surface" },
  { key: "text", label: "Text", hint: "Main text colour", preview: "text" },
];

/** Store settings, saved together with one button. Everything here can also be changed by asking the assistant. */
export function SettingsView({ onSaved }: { onSaved: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");

  const load = async () => {
    const d = await api<Data>("/api/settings");
    setData(d);
    setDraft(toDraft(d));
  };
  useEffect(() => {
    load().catch((e) => setError(String(e)));
  }, []);

  const dirty = data && draft ? JSON.stringify(toDraft(data)) !== JSON.stringify(draft) : false;

  async function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!data || !draft) return;
    setError(null);
    setStatus("saving");
    try {
      const body: Record<string, unknown> = { store: { title: draft.title, tagline: draft.tagline } };
      if (data.brand) body.brand = { colors: draft.colors, radius: draft.radius };
      if (data.cart) {
        const { colors: _cartColors, ...cart } = draft.cart!;
        body.cart = { ...cart, freeShippingThreshold: draft.goalOn ? Math.round(Number(draft.goal) * 100) : null };
      }
      await api("/api/settings", { method: "PATCH", body: JSON.stringify(body) });
      await load();
      setStatus("saved");
      setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2500);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus("idle");
    }
  }

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  return (
    <form className="settings-page" onSubmit={save}>
      <header className="view-header">
        <div>
          <h1>Settings</h1>
          <p className="muted">Your store's details, brand colours and cart. You can also ask the assistant to change any of these.</p>
        </div>
      </header>
      {error && <p className="notice">{error}</p>}
      {data && draft && (
        <div className="settings">
          <Section title="Store" description="Shown in your site's header and footer, and here in StoreRig.">
            <Logo data={data} onChange={() => load().then(onSaved)} />
            <div className="field">
              <label htmlFor="set-title">Store name</label>
              <input id="set-title" value={draft.title} onChange={(e) => set({ title: e.target.value })} required />
            </div>
            <div className="field">
              <label htmlFor="set-tagline">Tagline</label>
              <input id="set-tagline" value={draft.tagline} onChange={(e) => set({ tagline: e.target.value })} />
            </div>
          </Section>
          {data.brand && <BrandSection data={data} draft={draft} set={set} />}
          {draft.cart && <CartSection draft={draft} set={set} />}
          {!data.managed && <p className="muted">Brand and cart settings are available for the site StoreRig runs.</p>}
        </div>
      )}
      {data && (
        <div className="settings-savebar">
          <span className="muted">{status === "saved" ? "" : dirty ? "You have unsaved changes" : "All changes saved"}</span>
          {status === "saved" && <span className="saved">Saved</span>}
          <button type="submit" className="primary" disabled={!dirty || status === "saving"}>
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
    colors: d.brand?.colors ?? { brand: null, onBrand: null, accent: null, background: null, surface: null, text: null },
    radius: d.brand?.radius ?? null,
    cart: d.cart,
    goalOn: d.cart?.freeShippingThreshold != null,
    goal: d.cart?.freeShippingThreshold ? String(d.cart.freeShippingThreshold / 100) : "100",
  };
}

function Section(props: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="card settings-section">
      <div className="settings-section__head">
        <h2>{props.title}</h2>
        <p className="muted">{props.description}</p>
      </div>
      <div className="settings-section__body">{props.children}</div>
    </section>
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
      const res = await fetch("/api/settings/logo", { method: "POST", body: form });
      if (!res.ok) throw new Error((await res.json()).error ?? "Upload failed");
    });

  return (
    <div className="logo-row">
      <div className="logo-preview">{logo?.url ? <img src={logo.url} alt={logo.alt} /> : <span>{data.store.title || "Your store"}</span>}</div>
      <div className="logo-controls">
        <strong>Logo</strong>
        <span className="muted">
          {logo ? "Shown in your site's header and footer." : "No logo yet, so your site shows the store name as text."} Want one designed? Ask the
          assistant, e.g. “design a logo for my store”.
        </span>
        <div className="logo-buttons">
          <label className="primary file-button">
            {busy === "upload" ? "Uploading…" : logo ? "Replace" : "Upload"}
            <input type="file" accept="image/*" hidden disabled={busy !== null} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
          {logo && (
            <button type="button" className="link-button small" onClick={() => run("remove", () => api("/api/settings/logo", { method: "DELETE" }))} disabled={busy !== null}>
              Remove
            </button>
          )}
        </div>
        {error && <span className="row-sub warn">{error}</span>}
      </div>
    </div>
  );
}

const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);

function BrandSection({ data, draft, set }: { data: Data; draft: Draft; set: (p: Partial<Draft>) => void }) {
  const themeDefault = (k: (typeof colorRows)[number]) => String(data.theme?.preview[k.preview] ?? "#000000");
  const setColor = (key: ColorKey, value: string | null) => set({ colors: { ...draft.colors, [key]: value } });
  return (
    <Section title="Brand colours" description={`Layered on your theme${data.theme ? ` (${data.theme.name})` : ""}. Leave a colour on the theme default to follow the theme.`}>
      <div className="color-rows">
        {colorRows.map((row) => {
          const value = draft.colors[row.key];
          const shown = value ?? themeDefault(row);
          return (
            <div key={row.key} className="color-row">
              <label className="swatch" style={{ background: shown }}>
                <input type="color" value={isHex(shown) ? shown : "#000000"} onChange={(e) => setColor(row.key, e.target.value)} aria-label={`${row.label} colour`} />
              </label>
              <div className="color-row__text">
                <strong>{row.label}</strong>
                <span className="muted">{row.hint}</span>
              </div>
              {value ? (
                <button type="button" className="link-button small" onClick={() => setColor(row.key, null)}>
                  Reset to theme
                </button>
              ) : (
                <span className="pill">Theme default</span>
              )}
            </div>
          );
        })}
      </div>
      <div className="field">
        <label htmlFor="set-radius">Corner rounding {draft.radius === null ? "(theme default)" : `${draft.radius}px`}</label>
        <div className="range-row">
          <input id="set-radius" type="range" min={0} max={32} value={draft.radius ?? Number(data.theme?.preview.radius ?? 14)} onChange={(e) => set({ radius: Number(e.target.value) })} />
          {draft.radius !== null && (
            <button type="button" className="link-button small" onClick={() => set({ radius: null })}>
              Reset
            </button>
          )}
        </div>
      </div>
    </Section>
  );
}

function CartSection({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  const c = draft.cart!;
  const setCart = <K extends keyof CartSettings>(k: K, v: CartSettings[K]) => set({ cart: { ...c, [k]: v } });
  return (
    <Section title="Cart" description="The bag that slides out on your site.">
      <label className="check">
        <input type="checkbox" checked={draft.goalOn} onChange={(e) => set({ goalOn: e.target.checked })} />
        Show a free-shipping goal
      </label>
      {draft.goalOn && (
        <>
          <div className="field">
            <label htmlFor="set-goal">Free shipping on orders over ($)</label>
            <input id="set-goal" type="number" min="1" step="1" value={draft.goal} onChange={(e) => set({ goal: e.target.value })} />
            <span className="hint">The cart shows progress towards this. Apply the actual free shipping in your Stripe shipping rates.</span>
          </div>
          <div className="field">
            <label htmlFor="set-goal-msg">Message while short of the goal</label>
            <input id="set-goal-msg" value={c.freeShippingMessage} onChange={(e) => setCart("freeShippingMessage", e.target.value)} />
            <span className="hint">{"{amount}"} is what's left to spend, {"{threshold}"} the goal.</span>
          </div>
          <div className="field">
            <label htmlFor="set-goal-done">Message once reached</label>
            <input id="set-goal-done" value={c.freeShippingReachedMessage} onChange={(e) => setCart("freeShippingReachedMessage", e.target.value)} />
          </div>
        </>
      )}
      <div className="settings-grid">
        <div className="field">
          <label htmlFor="set-cart-title">Cart title</label>
          <input id="set-cart-title" value={c.title} onChange={(e) => setCart("title", e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="set-checkout">Checkout button</label>
          <input id="set-checkout" value={c.checkoutLabel} onChange={(e) => setCart("checkoutLabel", e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="set-side">Slides in from</label>
          <select id="set-side" value={c.side} onChange={(e) => setCart("side", e.target.value as CartSettings["side"])}>
            <option value="right">Right</option>
            <option value="left">Left</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="set-note">Small print</label>
          <input id="set-note" value={c.note} onChange={(e) => setCart("note", e.target.value)} />
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={c.openOnAdd} onChange={(e) => setCart("openOnAdd", e.target.checked)} />
        Open the cart when something is added
      </label>
      <label className="check">
        <input type="checkbox" checked={c.showThumbnails} onChange={(e) => setCart("showThumbnails", e.target.checked)} />
        Show product photos
      </label>
      <label className="check">
        <input type="checkbox" checked={c.showQuantityControls} onChange={(e) => setCart("showQuantityControls", e.target.checked)} />
        Show quantity buttons
      </label>
    </Section>
  );
}
