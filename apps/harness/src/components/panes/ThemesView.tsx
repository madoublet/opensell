import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/client.ts";
import { CheckIcon, EyeIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { SitePreview } from "../SitePreview.tsx";

interface Theme {
  id: string;
  name: string;
  description: string;
  fonts: { body: { name: string }; display: { name: string } };
  google: string | null; // the theme's Google Fonts stylesheet
  preview: { bg: string; surface: string; text: string; muted: string; brand: string; onBrand: string; accent: string; radius: number; buttonRadius: number; uppercase?: boolean; serif?: boolean };
}

/**
 * The theme on the store's real home page: the top of it (header and hero) rendered at desktop
 * width in a frame and scaled to fit the card, so every card features the merchant's own hero.
 */
function HeroShot({ src, label }: { src: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  const [loaded, setLoaded] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setScale(e.contentRect.width / 1280));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="relative aspect-[16/10] overflow-hidden bg-muted" aria-hidden="true">
      {!loaded && <Skeleton className="absolute inset-0 rounded-none" />}
      <iframe
        src={src}
        title={label}
        tabIndex={-1}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        className={cn("pointer-events-none absolute top-0 left-0 origin-top-left border-0 transition-opacity", loaded ? "opacity-100" : "opacity-0")}
        style={{ width: 1280, height: 800, transform: `scale(${scale})` }}
      />
    </div>
  );
}

/** Pick the website's look. Switching a theme keeps pages, products, forms and the cart. */
export function ThemesView({ onApplied }: { storeName?: string; onApplied: () => void }) {
  const [data, setData] = useState<{ themes: Theme[]; current: string | null; managed: boolean; siteUrl: string } | null>(null);
  const [previewing, setPreviewing] = useState<Theme | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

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
      <PageHeader title="Themes" />
      {message && (
        <Alert className="mb-4">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4">
        {data?.themes.map((t) => {
          const active = data.current === t.id;
          return (
            <Card key={t.id} className={cn("gap-0 overflow-hidden py-0", active && "ring-2 ring-primary")}>
              <HeroShot src={`${data.siteUrl}/?os_theme=${encodeURIComponent(t.id)}`} label={`Your home page in ${t.name}`} />
              <CardContent className="space-y-3 border-t p-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold">{t.name}</h3>
                    {active && (
                      <Badge>
                        <CheckIcon /> Current
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm leading-relaxed text-muted-foreground">{t.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {t.fonts.display.name} + {t.fonts.body.name}
                  </p>
                </div>
                {data.managed && (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setPreviewing(t)}>
                      <EyeIcon /> Preview
                    </Button>
                    {!active && (
                      <Button size="sm" onClick={() => apply(t)} disabled={busy !== null}>
                        {busy === t.id ? "Switching…" : "Use this theme"}
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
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
