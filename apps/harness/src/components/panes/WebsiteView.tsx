import { useEffect, useState } from "react";
import { api } from "../../lib/client.ts";
import { Icon } from "../icons.tsx";
import { SitePreview } from "../SitePreview.tsx";

interface SiteInfo {
  siteUrl: string;
  adminUrl: string;
  editUrl: string;
  reachable: boolean;
  site: { managed: false } | { managed: true; status: string; step: string; error: string | null; log: string[] };
}

export function WebsiteView({ version }: { version: number }) {
  const [data, setData] = useState<SiteInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    let live = true;
    api<SiteInfo>("/api/site")
      .then((d) => live && (setData(d), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [tick]);

  // Poll while a managed site is being created or started.
  const settingUp = data?.site.managed && !data.reachable && data.site.status !== "error";
  useEffect(() => {
    if (!settingUp) return;
    const t = setTimeout(() => setTick((n) => n + 1), 2000);
    return () => clearTimeout(t);
  }, [settingUp, tick]);

  async function retry() {
    await api("/api/site", { method: "POST" });
    setTick((n) => n + 1);
  }

  const site = data?.site;
  return (
    <div className="website">
      <header className="view-header">
        <div>
          <h1>Website</h1>
          <p className="muted">{data?.siteUrl ?? "…"}</p>
        </div>
        {data?.reachable && (
          <div className="view-actions">
            <button className="primary" onClick={() => setFullscreen(true)}>
              Full screen
            </button>
            <a className="button" href={data.editUrl} target="_blank" rel="noreferrer">
              Edit content <Icon name="external" size={14} />
            </a>
          </div>
        )}
      </header>
      {error && <p className="notice">{error}</p>}

      {data && !data.reachable && site?.managed && site.status !== "error" && (
        <div className="card empty">
          <h3 className="progress-title">
            <span className="spinner" aria-hidden="true" />
            {site.step || "Checking your website…"}
          </h3>
          <p>Open Sell is setting up an EmDash site for you. You can keep working in the meantime.</p>
        </div>
      )}

      {data && !data.reachable && site?.managed && site.status === "error" && (
        <div className="card empty">
          <h3>{site.step}</h3>
          <p>{site.error}</p>
          {site.log.length > 0 && (
            <details>
              <summary>Details</summary>
              <pre className="log">{site.log.join("\n")}</pre>
            </details>
          )}
          <button className="primary" onClick={retry}>
            Try again
          </button>
        </div>
      )}

      {data && !data.reachable && !site?.managed && (
        <div className="card empty">
          <h3>Your site isn't responding</h3>
          <p>
            Open Sell is connected to the EmDash site at <code>{data.siteUrl}</code> (<code>EMDASH_URL</code> in{" "}
            <code>.env</code>). Check that it's running, or clear <code>EMDASH_URL</code> to let Open Sell create a site for you.
          </p>
        </div>
      )}

      {/* Keyed on version so the preview reloads after the agent edits the site. */}
      {data?.reachable && <iframe key={version} className="preview" src={data.siteUrl} title="Site preview" />}
      {fullscreen && data && <SitePreview siteUrl={data.siteUrl} onClose={() => setFullscreen(false)} />}
    </div>
  );
}
