import * as lucide from "lucide";
import { raw, type Raw } from "./html.ts";

type IconNode = [string, Record<string, string | number>][];

/** A Lucide icon (ISC licence) as inline SVG, by kebab-case name; unknown names render nothing. */
export function icon(name: string | undefined, className = "size-5"): Raw {
  if (!name) return raw("");
  const key = name.replace(/(^|-)([a-z0-9])/g, (_, __, c: string) => c.toUpperCase());
  const node = (lucide as unknown as Record<string, IconNode | undefined>)[key];
  if (!Array.isArray(node)) return raw("");
  const children = node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
  return raw(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="${className}" aria-hidden="true">${children}</svg>`,
  );
}
