import { useEffect, useState } from "react";
import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const RETRY_MS = 3000;
const MAX_TRIES = 40; // about two minutes

/**
 * An image that may not be there yet (a photo the Designer just made reaches Stripe and the live
 * site a little after it's saved). Until it loads, it shows a soft pulsing placeholder and tries
 * again every few seconds, instead of the browser's broken-image icon; if it never arrives it
 * settles on a plain image icon.
 */
export function PendingImage({ src, alt = "", className }: { src: string; alt?: string; className?: string }) {
  const [tries, setTries] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setTries(0);
    setFailed(false);
  }, [src]);
  useEffect(() => {
    if (!failed || tries >= MAX_TRIES) return;
    const t = setTimeout(() => {
      setTries((n) => n + 1);
      setFailed(false);
    }, RETRY_MS);
    return () => clearTimeout(t);
  }, [failed, tries]);

  const url = tries && !/^(data|blob):/.test(src) ? `${src}${src.includes("?") ? "&" : "?"}retry=${tries}` : src;
  const gaveUp = failed && tries >= MAX_TRIES;
  return (
    <span className={cn("relative block overflow-hidden", className)}>
      {/* Hidden (not removed) while failing, so the retry's load or error still fires. */}
      <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} className={cn("size-full object-cover", failed && "invisible")} />
      {failed && (
        <span className={cn("absolute inset-0 grid place-items-center bg-muted text-muted-foreground", !gaveUp && "animate-pulse")} title={gaveUp ? "Image not available" : "Image on its way…"}>
          <ImageIcon className="size-1/2 max-h-5 max-w-5" />
        </span>
      )}
    </span>
  );
}
