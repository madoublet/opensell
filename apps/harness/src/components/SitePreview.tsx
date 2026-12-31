import { useState } from "react";
import { ExternalLinkIcon, Loader2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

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
  const [device, setDevice] = useState<Device>("desktop");
  const [loading, setLoading] = useState(true);
  const src = props.theme ? `${props.siteUrl}/?os_theme=${encodeURIComponent(props.theme.id)}` : props.siteUrl;

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent showCloseButton={false} className="flex h-dvh w-screen max-w-none flex-col gap-0 rounded-none border-0 bg-frame p-0 sm:max-w-none">
        <header className="flex items-center justify-between gap-4 border-b bg-background px-4 py-3">
          <div className="min-w-0">
            <DialogTitle className="text-sm">{props.theme ? `Previewing ${props.theme.name}` : "Your website"}</DialogTitle>
            <DialogDescription className="truncate text-xs">{props.theme ? "Not applied yet. Your live site is unchanged." : props.siteUrl}</DialogDescription>
          </div>
          <ToggleGroup type="single" variant="outline" size="sm" value={device} onValueChange={(v) => v && setDevice(v as Device)} aria-label="Screen size" className="max-[700px]:hidden">
            {(["desktop", "tablet", "phone"] as Device[]).map((d) => (
              <ToggleGroupItem key={d} value={d} className="px-3">
                {d[0]!.toUpperCase() + d.slice(1)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="flex items-center gap-2">
            {props.onApply && (
              <Button size="sm" onClick={props.onApply}>
                Use this theme
              </Button>
            )}
            <ButtonGroup>
              <Button variant="outline" size="icon-sm" asChild>
                <a href={src} target="_blank" rel="noreferrer" title="Open in a new tab" aria-label="Open in a new tab">
                  <ExternalLinkIcon />
                </a>
              </Button>
              <Button variant="outline" size="icon-sm" onClick={props.onClose} aria-label="Close preview">
                <XIcon />
              </Button>
            </ButtonGroup>
          </div>
        </header>
        <div className="relative flex flex-1 justify-center overflow-auto p-4">
          {loading && <Loader2Icon className="absolute top-1/2 left-1/2 size-5 -translate-1/2 animate-spin text-muted-foreground" aria-label="Loading" />}
          <iframe
            key={src}
            src={src}
            title="Website preview"
            className="h-full max-w-full rounded-xl border bg-white shadow-2xl transition-[width] duration-300"
            style={{ width: widths[device] }}
            onLoad={() => setLoading(false)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
