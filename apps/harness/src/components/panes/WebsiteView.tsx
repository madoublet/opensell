import { useEffect, useState } from "react";
import { useAgentFocus } from "../AgentFocus.tsx";
import { CheckIcon, ExternalLinkIcon, LoaderCircleIcon, MaximizeIcon, RotateCwIcon, UploadCloudIcon } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../lib/client.ts";
import { SitePreview } from "../SitePreview.tsx";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useFetch } from "./useFetch.ts";

interface PublishStatus {
  ready: boolean;
  reason: string | null;
  url: string | null;
  publishedAt: string | null;
  changed: boolean;
  busy: boolean;
  progress: string | null;
  error: string | null;
  provider: string;
  fixed: boolean; // published already: the target can't change
  targets: { id: string; label: string; description: string; ok: boolean; reason?: string }[];
}

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString();
};

interface WebsiteInfo {
  title: string;
  previewUrl: string;
  liveUrl: string | null;
  pages: { title: string; path: string; group: "pages" | "store" | "products" }[];
}

/**
 * The store's website, previewed exactly as it will be published. The assistant edits it;
 * this view shows any page, refreshing whenever the assistant changes something.
 */
export function WebsiteView({ version }: { version: number }) {
  const { data, error } = useFetch<WebsiteInfo>("/api/website", [version]);
  const [path, setPath] = useState("/");
  // While the assistant edits a page, preview that page, scrolled to the section it's changing.
  const focus = useAgentFocus();
  const [anchor, setAnchor] = useState<string | null>(null);
  useEffect(() => {
    if (focus?.section !== "website" || !focus.key) return;
    setPath(focus.key === "home" ? "/" : `/${focus.key}`);
    setAnchor(focus.anchor ?? null);
  }, [focus?.section, focus?.key, focus?.anchor]);
  const [reload, setReload] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [status, setStatus] = useState<PublishStatus | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [choice, setChoice] = useState<string | null>(null); // where to publish the first time
  // Publishing also happens automatically after changes, so keep the status fresh.
  useEffect(() => {
    let live = true;
    const load = () => api<PublishStatus>("/api/website/publish").then((s) => live && setStatus(s)).catch(() => {});
    void load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [version]);
  const publish = async () => {
    setPublishing(true);
    try {
      const r = await api<{ url: string; seconds: number }>("/api/website/publish", { method: "POST", body: JSON.stringify({ provider: status?.fixed ? undefined : target?.id }) });
      toast.success(`Published in ${r.seconds}s`);
      setStatus(await api<PublishStatus>("/api/website/publish"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPublishing(false);
    }
  };
  const busy = publishing || Boolean(status?.busy);
  const target = status?.targets.find((t) => t.id === (status.fixed ? status.provider : (choice ?? status.provider)));
  const ready = Boolean(target?.ok);
  const note = !status
    ? null
    : busy
      ? (status.progress ?? "Publishing…")
      : status.error
        ? "Last publish failed"
        : !ready
          ? (target?.reason ?? status.reason)
          : status.publishedAt && !status.changed
            ? `Live · published ${ago(status.publishedAt)}`
            : status.publishedAt
              ? "Changes not published yet"
              : "Not published yet";
  const src = data ? `${data.previewUrl}${path === "/" ? "/" : path}${anchor ? `#${anchor}` : ""}` : null;
  const pages = data?.pages.filter((p) => p.group === "pages") ?? [];
  const storePages = data?.pages.filter((p) => p.group === "store") ?? [];
  const products = data?.pages.filter((p) => p.group === "products") ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Website"
        note={note}
        actions={
          <>
            <Button variant="outline" size="icon" onClick={() => setReload((r) => r + 1)} aria-label="Reload preview" title="Reload">
              <RotateCwIcon />
            </Button>
            <Button variant="outline" onClick={() => setFullscreen(true)} disabled={!data}>
              <MaximizeIcon /> Full screen
            </Button>
            {status && !status.fixed && status.targets.length > 1 && (
              <Select value={target?.id} onValueChange={setChoice} disabled={busy}>
                <SelectTrigger className="w-auto" aria-label="Where to publish">
                  <span className="text-muted-foreground">To</span> <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {status.targets.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.label}
                      {!t.ok && <span className="text-muted-foreground"> (not set up)</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button variant="outline" onClick={publish} disabled={busy || !status || !ready || (!status.changed && Boolean(status.publishedAt))}>
              {busy ? <LoaderCircleIcon className="animate-spin" /> : status && !status.changed && status.publishedAt ? <CheckIcon /> : <UploadCloudIcon />}
              {status && !status.changed && status.publishedAt && !busy ? "Published" : "Publish"}
            </Button>
            {data?.liveUrl && (
              <Button variant="outline" asChild>
                <a href={data.liveUrl} target="_blank" rel="noreferrer">
                  <ExternalLinkIcon /> Open live site
                </a>
              </Button>
            )}
          </>
        }
      />
      {status?.error && !busy && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{status.error}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {data && (
        <div className="mb-3 flex items-center gap-3">
          <Select value={path} onValueChange={(p) => { setPath(p); setAnchor(null); }}>
            <SelectTrigger className="w-64" aria-label="Page">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Pages</SelectLabel>
                {pages.map((p) => (
                  <SelectItem key={p.path} value={p.path}>
                    {p.title}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Store pages</SelectLabel>
                {storePages.map((p) => (
                  <SelectItem key={p.path} value={p.path}>
                    {p.title}
                  </SelectItem>
                ))}
              </SelectGroup>
              {products.length > 0 && (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>Products</SelectLabel>
                    {products.map((p) => (
                      <SelectItem key={p.path} value={p.path}>
                        {p.title}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              )}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">{path.split("?")[0]}</span>
        </div>
      )}
      {src && <iframe key={`${version}-${reload}-${path}`} className="min-h-[400px] w-full flex-1 rounded-xl border bg-white" src={src} title="Website preview" />}
      {fullscreen && src && <SitePreview siteUrl={src.replace(/\/$/, "")} onClose={() => setFullscreen(false)} />}
    </div>
  );
}
