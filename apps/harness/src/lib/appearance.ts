/** Open Sell's own light/dark mode (this browser only). The class is applied before first paint by index.astro. */
export type Appearance = "light" | "dark" | "system";

const KEY = "opensell.appearance";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

export function getAppearance(): Appearance {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function applyAppearance(a: Appearance = getAppearance()) {
  document.documentElement.classList.toggle("dark", a === "dark" || (a === "system" && media().matches));
}

export function setAppearance(a: Appearance) {
  try {
    if (a === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, a);
  } catch {}
  applyAppearance(a);
}

/** Keeps "system" in step when the OS switches between light and dark. */
export function watchSystemAppearance(): () => void {
  const onChange = () => getAppearance() === "system" && applyAppearance("system");
  const m = media();
  m.addEventListener("change", onChange);
  return () => m.removeEventListener("change", onChange);
}
