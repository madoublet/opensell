import { describe, expect, it } from "vitest";
import { sanitizeHtml, scopeCss } from "../../storefront/src/lib/opensell/html.ts";

describe("custom design block", () => {
  it("strips anything that could run code", () => {
    const html = sanitizeHtml(`<div onclick="steal()"><script>alert(1)</script><a href="javascript:alert(1)">x</a><iframe src="https://e.x"></iframe><img src="/a.jpg" onerror="x()" alt=""><style>body{}</style><p>ok</p></div>`);
    expect(html).toBe(`<div><a href="#">x</a><img src="/a.jpg" alt=""><p>ok</p></div>`);
  });

  it("scopes every selector to the section, including inside media queries", () => {
    const css = scopeCss(`/* c */ :scope { display: grid } h2, .lead { color: red } body { margin: 0 } @media (max-width: 600px) { .grid { gap: 8px } } @keyframes up { from { opacity: 0 } to { opacity: 1 } } @import url(x.css); a{b:c}`, "#s");
    expect(css).toBe("#s{ display: grid }#s h2,#s .lead{ color: red }#s{ margin: 0 }@media (max-width: 600px){#s .grid{ gap: 8px }}@keyframes up{ from { opacity: 0 } to { opacity: 1 } }#s a{b:c}");
  });
});
