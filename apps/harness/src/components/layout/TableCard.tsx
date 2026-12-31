import type { ReactNode } from "react";
import { SearchIcon } from "lucide-react";

/**
 * A list's card: a search bar across the top (no box of its own, a divider under it), then the
 * table, or `empty` (a title and a line) when nothing matches. As in Fundlet's admin.
 */
export function TableCard(props: {
  search: { value: string; onChange: (v: string) => void; placeholder: string; label: string };
  empty?: { title: string; text?: ReactNode } | null;
  children?: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <label className="flex items-center gap-2.5 border-b px-4">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          type="search"
          value={props.search.value}
          onChange={(e) => props.search.onChange(e.target.value)}
          placeholder={props.search.placeholder}
          aria-label={props.search.label}
          className="h-12 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </label>
      {props.empty ? (
        <div className="px-6 py-12 text-center">
          <h2 className="mb-1 font-medium">{props.empty.title}</h2>
          {props.empty.text && <p className="text-sm text-muted-foreground">{props.empty.text}</p>}
        </div>
      ) : (
        props.children
      )}
    </div>
  );
}
