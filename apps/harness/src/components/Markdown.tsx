import type { ReactNode } from "react";

/**
 * Renders the light Markdown models write in chat: paragraphs, bullet and
 * numbered lists, headings, **bold**, *italic*, `code`, [links](url) and bare URLs.
 * Builds React elements (never raw HTML), so model output can't inject markup.
 */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }

    const bullet = /^\s*[-*•]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    const list = bullet.test(line) ? bullet : numbered.test(line) ? numbered : null;
    if (list) {
      const items: string[] = [];
      while (i < lines.length && (list.test(lines[i]!) || (items.length && /^\s{2,}\S/.test(lines[i]!)))) {
        if (list.test(lines[i]!)) items.push(lines[i]!.replace(list, ""));
        else items[items.length - 1] += " " + lines[i]!.trim(); // wrapped continuation line
        i++;
        while (i < lines.length && !lines[i]!.trim() && i + 1 < lines.length && list.test(lines[i + 1]!)) i++; // loose lists
      }
      const children = items.map((item, k) => <li key={k}>{inline(item)}</li>);
      blocks.push(list === bullet ? <ul key={blocks.length}>{children}</ul> : <ol key={blocks.length}>{children}</ol>);
      continue;
    }

    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <p key={blocks.length} className="font-semibold">
          {inline(heading[1]!)}
        </p>,
      );
      i++;
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !bullet.test(lines[i]!) && !numbered.test(lines[i]!) && !/^#{1,4}\s/.test(lines[i]!)) {
      para.push(lines[i]!);
      i++;
    }
    blocks.push(
      <p key={blocks.length}>
        {para.flatMap((l, k) => (k ? [<br key={`br${k}`} />, ...inline(l)] : inline(l)))}
      </p>,
    );
  }

  return (
    <div className="space-y-2 [&_a]:underline [&_a]:underline-offset-2 [&_a]:[overflow-wrap:anywhere] [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_li+li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
      {blocks}
    </div>
  );
}

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s)]+|\*[^*\s][^*]*\*)/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, k) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={k}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={k}>{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) return safeLink(link[2]!, link[1]!, k);
    if (/^https?:\/\//.test(part)) return safeLink(part, part, k);
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={k}>{part.slice(1, -1)}</em>;
    return part;
  });
}

function safeLink(href: string, label: string, key: number): ReactNode {
  if (!/^https?:\/\//i.test(href)) return label; // only http(s) links are clickable
  return (
    <a key={key} href={href} target="_blank" rel="noreferrer">
      {label}
    </a>
  );
}
