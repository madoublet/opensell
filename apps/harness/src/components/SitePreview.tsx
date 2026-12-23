import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons.tsx";

type Device = "desktop" | "tablet" | "phone";
const widths: Record<Device, string> = { desktop: "100%", tablet: "820px", phone: "390px" };

/**
 * Full-screen live preview of the website, optionally in a theme that isn't applied yet
 * (?os_theme=<id>, which the site's Open Sell middleware honours). Esc closes.
 */
export function SitePreview(props: {
  siteUrl: string;
  theme?: { id: string; name: string } | null; // preview this theme without applying it
  onApply?: () => void; // shows "Use this theme" when given
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [device, setDevice] = useState<Device>("desktop");
  const [loading, setLoading] = useState(true);
  const src = props.theme ? `${props.siteUrl}/?os_theme=${encodeURIComponent(props.theme.id)}` : props.siteUrl;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} className="site-preview" onClose={props.onClose} aria-label="Website preview">
      <header className="site-preview__bar">
        <div className="site-preview__title">
          <strong>{props.theme ? `Previewing ${props.theme.name}` : "Your website"}</strong>
          <span className="muted">{props.theme ? "Not applied yet. Your live site is unchanged." : props.siteUrl}</span>
        </div>
        <div className="site-preview__devices" role="radiogroup" aria-label="Screen size">
          {(["desktop", "tablet", "phone"] as Device[]).map((d) => (
            <button key={d} type="button" role="radio" aria-checked={device === d} className={device === d ? "is-on" : ""} onClick={() => setDevice(d)}>
              {d[0]!.toUpperCase() + d.slice(1)}
            </button>
          ))}
        </div>
        <div className="site-preview__actions">
          <a className="icon-button" href={src} target="_blank" rel="noreferrer" title="Open in a new tab" aria-label="Open in a new tab">
            <Icon name="external" />
          </a>
          {props.onApply && (
            <button className="primary" onClick={props.onApply}>
              Use this theme
            </button>
          )}
          <button className="icon-button" onClick={() => dialog.current?.close()} aria-label="Close preview">
            <Icon name="close" />
          </button>
        </div>
      </header>
      <div className="site-preview__stage">
        {loading && <span className="spinner site-preview__spinner" aria-label="Loading" />}
        <iframe
          key={src}
          src={src}
          title="Website preview"
          className={`site-preview__frame site-preview__frame--${device}`}
          style={{ width: widths[device] }}
          onLoad={() => setLoading(false)}
        />
      </div>
    </dialog>
  );
}
