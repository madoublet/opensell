import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/client.ts";
import { Alert, AlertDescription } from "@/components/ui/alert";

/**
 * An app's admin screen: an MCP Apps UI resource (spec 2026-01-26) in a sandboxed frame.
 *
 * The frame is `srcdoc` with `sandbox="allow-scripts"` and no `allow-same-origin`, so it runs in
 * an opaque origin of its own: it can't touch Open Sell's page, storage or cookies. A CSP meta
 * tag (from the resource's declared domains, default none) is added as its first element. It
 * talks only through this bridge (postMessage JSON-RPC), which can call just this app's own
 * tools, through Open Sell's policy gate.
 */

interface ScreenData {
  html: string;
  csp: Record<string, string[]>;
  prefersBorder: boolean | null;
  toolInput: Record<string, unknown>;
  toolResult: unknown;
  tool: string;
}

const domains = (list: string[] | undefined) => (list ?? []).filter((d) => /^https:\/\/[\w.-]+(:\d+)?$|^https:\/\/\*\.[\w.-]+$/.test(d)).join(" ");

/** The frame's CSP: the spec's restrictive default, widened only by the https domains the app declared. */
function cspFor(csp: Record<string, string[]>): string {
  const res = domains(csp.resourceDomains);
  const connect = domains(csp.connectDomains);
  const frames = domains(csp.frameDomains);
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${res}`,
    `style-src 'unsafe-inline' ${res}`,
    `img-src data: blob: ${res}`,
    `font-src data: ${res}`,
    `media-src data: ${res}`,
    `connect-src ${connect || "'none'"}`,
    `frame-src ${frames || "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

function withCsp(html: string, csp: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, "&quot;")}">`;
  // First thing in the document, before anything that could run.
  const doctype = html.match(/^\s*<!doctype[^>]*>/i);
  return doctype ? `${doctype[0]}${meta}${html.slice(doctype[0].length)}` : `${meta}${html}`;
}

/** Open Sell's theme as MCP Apps style variables, so screens look native. */
function hostContext() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim() || undefined;
  return {
    theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
    displayMode: "inline",
    availableDisplayModes: ["inline"],
    locale: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    platform: "web",
    styles: {
      variables: {
        "--color-background-primary": v("--background"),
        "--color-background-secondary": v("--muted"),
        "--color-text-primary": v("--foreground"),
        "--color-text-secondary": v("--muted-foreground"),
        "--color-border-primary": v("--border"),
        "--font-sans": css.fontFamily,
        "--border-radius-md": v("--radius"),
      },
    },
  };
}

export function AppScreen({ appId, screenId }: { appId: string; screenId: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [data, setData] = useState<ScreenData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [height, setHeight] = useState(480);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    api<ScreenData>(`/api/mcp-apps/${encodeURIComponent(appId)}/screens/${encodeURIComponent(screenId)}`)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [appId, screenId]);

  useEffect(() => {
    if (!data) return;
    const win = () => frame.current?.contentWindow ?? null;
    const reply = (id: unknown, result: unknown) => win()?.postMessage({ jsonrpc: "2.0", id, result }, "*");
    const fail = (id: unknown, message: string, code = -32000) => win()?.postMessage({ jsonrpc: "2.0", id, error: { code, message } }, "*");
    const notify = (method: string, params: unknown) => win()?.postMessage({ jsonrpc: "2.0", method, params }, "*");

    async function onMessage(e: MessageEvent) {
      if (!frame.current || e.source !== frame.current.contentWindow) return; // only this frame
      const msg = e.data as { id?: unknown; method?: string; params?: Record<string, unknown> };
      if (!msg || typeof msg.method !== "string") return;
      const p = msg.params ?? {};
      switch (msg.method) {
        case "ui/initialize":
          return reply(msg.id, {
            protocolVersion: "2026-01-26",
            hostInfo: { name: "Open Sell", version: "0.1.0" },
            hostCapabilities: { openLinks: {}, serverTools: {}, logging: {} },
            hostContext: { ...hostContext(), toolInfo: { tool: { name: data!.tool } } },
          });
        case "ui/notifications/initialized":
          notify("ui/notifications/tool-input", { arguments: data!.toolInput });
          return notify("ui/notifications/tool-result", data!.toolResult);
        case "ui/notifications/size-changed":
          if (typeof p.height === "number") setHeight(Math.min(Math.max(120, Math.ceil(p.height)), 4000));
          return;
        case "tools/call":
          try {
            const r = await api<{ result: unknown }>(`/api/mcp-apps/${encodeURIComponent(appId)}/call`, { method: "POST", body: JSON.stringify({ name: p.name, arguments: p.arguments ?? {} }) });
            return reply(msg.id, r.result);
          } catch (err) {
            return fail(msg.id, err instanceof Error ? err.message : String(err));
          }
        case "ui/open-link": {
          const url = typeof p.url === "string" ? p.url : "";
          if (!/^https:\/\//.test(url)) return fail(msg.id, "Invalid URL");
          window.open(url, "_blank", "noopener,noreferrer");
          return reply(msg.id, {});
        }
        case "ui/request-display-mode":
          return reply(msg.id, { mode: "inline" });
        case "ui/update-model-context":
        case "ping":
          return reply(msg.id, {});
        case "notifications/message":
          return;
        default:
          if (msg.id !== undefined) fail(msg.id, `${msg.method} isn't supported`, -32601);
      }
    }
    addEventListener("message", onMessage);
    // Keep the screen's theme in step with Open Sell's.
    const observer = new MutationObserver(() => notify("ui/notifications/host-context-changed", hostContext()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      removeEventListener("message", onMessage);
      observer.disconnect();
    };
  }, [data, appId]);

  if (error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <iframe
      ref={frame}
      title="App screen"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={withCsp(data.html, cspFor(data.csp))}
      style={{ height }}
      className={data.prefersBorder === false ? "block w-full border-0 bg-transparent" : "block w-full rounded-xl border bg-card"}
    />
  );
}
