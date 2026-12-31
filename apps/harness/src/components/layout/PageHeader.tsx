import type { ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { ButtonGroup } from "@/components/ui/button-group";
import { cn } from "@/lib/utils";

/**
 * The bar at the top of every screen: a breadcrumb on the left (`back` adds the parent before the
 * title) and the actions top right as one group of outline buttons (pass `<Button variant="outline">`s),
 * so every page looks and works the same. It spans the view edge to edge and stays pinned while
 * scrolling. `note` is a short status shown just left of the actions (e.g. "Unsaved changes").
 * There's no description line: anything a page needs to say goes in its first totals block.
 */
export function PageHeader(props: {
  title: ReactNode;
  actions?: ReactNode;
  note?: ReactNode;
  leading?: ReactNode;
  /** A detail page (product, customer): the list it came from, as the first crumb. */
  back?: { label: string; onClick: () => void };
  className?: string;
}) {
  const crumb = <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />;
  return (
    <header
      className={cn(
        // -m/px-(--view-*) reach out to the view's edges (main sets those padding variables); sticky offsets count from inside that padding, hence -top.
        "sticky -top-(--view-y) z-10 -mx-(--view-x) -mt-(--view-y) mb-6 flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-background px-(--view-x) py-2.5",
        props.className,
      )}
    >
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 basis-60 items-center gap-2">
        {props.leading && <span className="flex shrink-0">{props.leading}</span>}
        {props.back && (
          <>
            <button type="button" onClick={props.back.onClick} className="truncate text-[15px] text-muted-foreground hover:text-foreground hover:underline">
              {props.back.label}
            </button>
            {crumb}
          </>
        )}
        <h1 className="truncate text-[15px] font-semibold tracking-normal">{props.title}</h1>
      </nav>
      {(props.actions || props.note) && (
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {props.note && <span className="text-xs whitespace-nowrap text-muted-foreground">{props.note}</span>}
          {props.actions && <ButtonGroup>{props.actions}</ButtonGroup>}
        </div>
      )}
    </header>
  );
}
