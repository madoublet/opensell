// Added by Open Sell: cleaning and scoping for the custom design block.

/** Removes anything that could run code: script/iframe/object tags, on* handlers, javascript: URLs. */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<\s*(script|iframe|object|embed|style|noscript|template)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "") // with their contents
    .replace(/<\s*\/?\s*(script|iframe|object|embed|link|meta|base|form|style|noscript|template)\b[^>]*>/gi, "") // stray or void tags
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src|action|formaction|xlink:href)\s*=\s*(["'])\s*(javascript|vbscript|data:text\/html)[^"']*\2/gi, '$1="#"');
  // (CSS belongs in the css field, where it's scoped; <style> tags above are dropped.)
}

/**
 * Prefixes every selector with `scope` (e.g. #os-design-ab12) so the CSS only reaches this
 * section. Handles @media / @supports / @container blocks; drops @import and @font-face.
 * `:scope` and `&` mean the section itself.
 */
export function scopeCss(css: string, scope: string): string {
  const src = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/<\/?style[^>]*>/gi, "")
    .replace(/@(import|charset|namespace)\b[^;{]*;/gi, ""); // statement at-rules have no block
  let out = "";
  let i = 0;
  const readBlock = (start: number): [string, number] => {
    let depth = 0;
    for (let j = start; j < src.length; j++) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}" && --depth === 0) return [src.slice(start + 1, j), j + 1];
    }
    return [src.slice(start + 1), src.length];
  };
  while (i < src.length) {
    const brace = src.indexOf("{", i);
    if (brace === -1) break;
    const prelude = src.slice(i, brace).trim();
    const [body, next] = readBlock(brace);
    i = next;
    if (/^@(import|font-face|charset|namespace)/i.test(prelude)) continue;
    if (/^@(media|supports|container|layer)/i.test(prelude)) out += `${prelude}{${scopeCss(body, scope)}}`;
    else if (/^@keyframes/i.test(prelude)) out += `${prelude}{${body}}`;
    else {
      const selectors = prelude
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => (/^(:scope|&)/.test(s) ? s.replace(/^(:scope|&)/, scope) : /^(html|body|:root)\b/.test(s) ? scope : `${scope} ${s}`));
      if (selectors.length) out += `${selectors.join(",")}{${body}}`;
    }
  }
  return out;
}
