import { escape, raw, type Raw } from "./html.ts";

/**
 * The small Markdown subset page text uses: paragraphs, "- " lists, "## " subheadings,
 * **bold**, *italic* and [links](href). Everything else is escaped text.
 */
export function markdown(src: string): Raw {
  const blocks = src.replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
  return raw(
    blocks
      .map((b) => {
        const lines = b.split("\n");
        if (lines.every((l) => /^\s*[-*] /.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*] /, ""))}</li>`).join("")}</ul>`;
        const h = /^(#{2,3}) (.+)$/.exec(b);
        if (h && lines.length === 1) return `<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`;
        return `<p>${lines.map(inline).join("<br>")}</p>`;
      })
      .join(""),
  );
}

function inline(s: string): string {
  return escape(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\(((?:\/|#|https:\/\/|mailto:)[^)\s]*)\)/g, (_, label: string, href: string) => `<a href="${href}">${label}</a>`);
}
