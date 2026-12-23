import { useEffect, useState } from "react";
import { api } from "../../lib/client.ts";
import { Icon } from "../icons.tsx";
import { SitePreview } from "../SitePreview.tsx";

interface Theme {
  id: string;
  name: string;
  description: string;
  fonts: { body: { name: string; weights: number[] }; display: { name: string; weights: number[] } };
  preview: { bg: string; surface: string; text: string; muted: string; brand: string; onBrand: string; accent: string; radius: number; buttonRadius: number; uppercase?: boolean; serif?: boolean };
}

/** Loads each theme's fonts from Google Fonts once, so previews show the real typefaces. */
function useThemeFonts(themes: Theme[]) {
  useEffect(() => {
    if (!themes.length || document.getElementById("theme-fonts")) return;
    const families = new Map<string, Set<number>>();
    for (const t of themes) {
      for (const f of [t.fonts.body, t.fonts.display]) {
        const set = families.get(f.name) ?? new Set();
        f.weights.forEach((w) => set.add(w));
        families.set(f.name, set);
      }
    }
    const query = [...families]
      .map(([name, weights]) => `family=${encodeURIComponent(name).replace(/%20/g, "+")}:wght@${[...weights].sort((a, b) => a - b).join(";")}`)
      .join("&");
    const link = Object.assign(document.createElement("link"), { id: "theme-fonts", rel: "stylesheet", href: `https://fonts.googleapis.com/css2?${query}&display=swap` });
    document.head.append(link);
  }, [themes]);
}

interface StoreLook {
  name: string | null;
  hero: string | null;
  products: { name: string; price: string | null; image: string | null }[];
}

/** A miniature storefront in the theme's fonts, colours and shapes, using the store's own name and photos. */
function Preview({ theme, store, fallbackName }: { theme: Theme; store: StoreLook; fallbackName: string }) {
  const p = theme.preview;
  const display = `"${theme.fonts.display.name}", ${p.serif ? "serif" : "sans-serif"}`;
  const body = `"${theme.fonts.body.name}", sans-serif`;
  const upper = p.uppercase ? "uppercase" : "none";
  const square = !p.radius;
  const tiles = store.products.length ? store.products : [{ name: "Product", price: "$0", image: null }, { name: "Product", price: "$0", image: null }, { name: "Product", price: "$0", image: null }];
  return (
    <div className="theme-preview" style={{ background: p.bg, color: p.text, fontFamily: body }} aria-hidden="true">
      <div className="tp-nav" style={{ borderRadius: square ? 0 : 999, border: square ? `2px solid ${p.text}` : undefined, background: p.bg }}>
        <span style={{ fontWeight: 600, textTransform: upper, fontFamily: p.serif ? display : body }}>{store.name ?? fallbackName}</span>
        <span className="tp-links" style={{ color: p.muted, textTransform: upper }}>Shop · Drops</span>
      </div>
      <div className="tp-hero-row">
        <div>
          <div className="tp-hero" style={{ fontFamily: display, textTransform: upper, fontWeight: p.uppercase || p.serif ? 400 : 600 }}>
            New season.
          </div>
          <span className="tp-btn" style={{ background: p.brand, color: p.onBrand, borderRadius: p.buttonRadius, boxShadow: p.uppercase ? `3px 3px 0 ${p.accent}` : undefined, textTransform: upper }}>
            Shop all
          </span>
        </div>
        {store.hero && <img className="tp-hero-img" src={store.hero} alt="" style={{ borderRadius: square ? 0 : Math.min(Number(p.radius), 14), border: square ? `2px solid ${p.text}` : undefined }} />}
      </div>
      <div className="tp-grid">
        {tiles.map((t, i) => (
          <div key={i} className="tp-product">
            <div className="tp-tile" style={{ background: p.surface, borderRadius: p.radius, border: square ? `2px solid ${p.text}` : undefined }}>
              {t.image && <img src={t.image} alt="" style={{ borderRadius: square ? 0 : Number(p.radius) - 2 }} />}
            </div>
            <span className="tp-name" style={{ textTransform: upper, fontFamily: p.serif ? display : body }}>{t.name}</span>
            <span className="tp-price" style={{ color: p.muted }}>{t.price}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Pick the website's look. Switching a theme keeps pages, products, forms and the cart. */
export function ThemesView({ storeName, onApplied }: { storeName: string; onApplied: () => void }) {
  const [data, setData] = useState<{ themes: Theme[]; current: string | null; managed: boolean; siteUrl: string; store: StoreLook } | null>(null);
  const [previewing, setPreviewing] = useState<Theme | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useThemeFonts(data?.themes ?? []);

  useEffect(() => {
    api<typeof data & object>("/api/themes").then(setData).catch((e) => setMessage(String(e)));
  }, []);

  async function apply(t: Theme) {
    setBusy(t.id);
    setMessage(null);
    try {
      await api("/api/themes", { method: "POST", body: JSON.stringify({ id: t.id }) });
      setData((d) => (d ? { ...d, current: t.id } : d));
      setMessage(`Your site now uses ${t.name}.`);
      onApplied(); // the site picks the new theme up on its next page load
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="view-header">
        <div>
          <h1>Themes</h1>
          <p className="muted">The overall look of your website. Your pages, products and cart stay the same.</p>
        </div>
      </header>
      {message && <p className="notice">{message}</p>}
      {data && !data.managed && (
        <div className="card empty">
          <h3>Themes aren't available here</h3>
          <p>Open Sell is connected to an existing EmDash site (EMDASH_URL), so its look is managed there.</p>
        </div>
      )}
      <div className="themes">
        {data?.themes.map((t) => {
          const active = data.current === t.id;
          return (
            <article key={t.id} className={`theme-card${active ? " active" : ""}`}>
              <Preview theme={t} store={data.store} fallbackName={storeName} />
              <div className="theme-info">
                <div className="theme-title">
                  <h3>{t.name}</h3>
                  {active && (
                    <span className="pill ok">
                      <Icon name="check" size={12} /> Current
                    </span>
                  )}
                </div>
                <p className="muted">{t.description}</p>
                <p className="theme-fonts">
                  {t.fonts.display.name} + {t.fonts.body.name}
                </p>
                {data.managed && (
                  <div className="theme-actions">
                    <button className="primary" onClick={() => setPreviewing(t)}>
                      <Icon name="external" size={14} /> Preview
                    </button>
                    {!active && (
                      <button className="primary" onClick={() => apply(t)} disabled={busy !== null}>
                        {busy === t.id ? "Switching…" : "Use this theme"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {previewing && data && (
        <SitePreview
          siteUrl={data.siteUrl}
          theme={data.current === previewing.id ? null : previewing}
          onApply={data.current === previewing.id ? undefined : () => apply(previewing).then(() => setPreviewing(null))}
          onClose={() => setPreviewing(null)}
        />
      )}
    </>
  );
}
