import { useEffect, useRef, useState } from "react";

const STORAGE_KEY = "storerig.agentWidth";
export const DEFAULT_AGENT_WIDTH = 360;
const MIN = 280;
const maxWidth = () => Math.max(MIN, Math.min(720, window.innerWidth - 520)); // leave room for menu + view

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

/** Drag handle between the agent pane and the workspace. Double-click resets; arrow keys nudge. */
export function ResizeHandle({ width, onResize }: { width: number; onResize: (w: number) => void }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef({ x: 0, width: 0 });

  // Keep the width valid when the window shrinks.
  useEffect(() => {
    const fit = () => onResize(clamp(width));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [width, onResize]);

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, width };
    setDragging(true);
    document.body.classList.add("resizing"); // stops the site preview iframe from eating pointer events
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (dragging) onResize(clamp(start.current.width + e.clientX - start.current.x));
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
    document.body.classList.remove("resizing");
    saveAgentWidth(width);
  }

  function set(w: number) {
    const next = clamp(w);
    onResize(next);
    saveAgentWidth(next);
  }

  return (
    <div
      className={`resize-handle${dragging ? " dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize assistant panel"
      aria-valuenow={width}
      aria-valuemin={MIN}
      aria-valuemax={maxWidth()}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => set(DEFAULT_AGENT_WIDTH)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") set(width - 24);
        else if (e.key === "ArrowRight") set(width + 24);
        else return;
        e.preventDefault();
      }}
    >
      <span className="resize-grip" />
    </div>
  );
}
