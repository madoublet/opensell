import { useEffect, useRef, useState } from "react";

// A new key for the floating panel, so widths saved for the old docked column don't carry over.
const STORAGE_KEY = "opensell.assistantWidth";
export const DEFAULT_AGENT_WIDTH = 420;
const MIN = 280;
const maxWidth = () => Math.max(MIN, Math.min(720, window.innerWidth - 48));

const clamp = (w: number) => Math.round(Math.min(maxWidth(), Math.max(MIN, w)));

export function readAgentWidth(): number {
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEY));
    return saved ? clamp(saved) : DEFAULT_AGENT_WIDTH;
  } catch {
    return DEFAULT_AGENT_WIDTH;
  }
}

function saveAgentWidth(w: number) {
  try {
    localStorage.setItem(STORAGE_KEY, String(w));
  } catch {}
}

/** Drag handle on the floating assistant's left edge. Double-click resets; arrow keys nudge. */
export function ResizeHandle({ width, onResize }: { width: number; onResize: (w: number) => void }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef({ x: 0, width: 0 });

  // Keep the width valid when the window shrinks.
  useEffect(() => {
    const fit = () => onResize(clamp(width));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [width, onResize]);

  // While dragging, listen on the window, not just the handle: a release over the site preview,
  // outside the window or after the handle loses pointer capture must still end the drag.
  const latest = useRef(width);
  latest.current = width;
  useEffect(() => {
    if (!dragging) return;
    const end = () => {
      setDragging(false);
      document.body.classList.remove("resizing");
      saveAgentWidth(latest.current);
    };
    const move = (e: PointerEvent) => {
      if (e.buttons === 0) return end(); // the button was released somewhere we didn't hear about
      // The assistant is on the right, so dragging left makes it wider.
      onResize(clamp(start.current.width - (e.clientX - start.current.x)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
    };
  }, [dragging, onResize]);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    start.current = { x: e.clientX, width };
    setDragging(true);
    document.body.classList.add("resizing"); // stops the site preview iframes from eating pointer events
  }

  function set(w: number) {
    const next = clamp(w);
    onResize(next);
    saveAgentWidth(next);
  }

  return (
    <div
      className="group grid cursor-col-resize touch-none place-items-center outline-none max-[900px]:hidden"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize assistant panel"
      aria-valuenow={width}
      aria-valuemin={MIN}
      aria-valuemax={maxWidth()}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onLostPointerCapture={() => dragging && window.dispatchEvent(new PointerEvent("pointerup"))}
      onDoubleClick={() => set(DEFAULT_AGENT_WIDTH)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") set(width + 24);
        else if (e.key === "ArrowRight") set(width - 24);
        else return;
        e.preventDefault();
      }}
    >
      <span
        className={`h-10 w-1 rounded-full bg-muted-foreground/40 opacity-0 transition-all group-hover:opacity-100 group-focus-visible:opacity-100 group-hover:h-14 group-hover:bg-muted-foreground/70 group-focus-visible:h-14 group-focus-visible:bg-muted-foreground/70 ${dragging ? "!h-18 !bg-foreground opacity-100" : ""}`}
      />
    </div>
  );
}
