import type { AppDef } from "@opensell/data";
import { initials } from "../../lib/client.ts";
import { BlocksIcon, CodeXmlIcon, ExternalLinkIcon, GlobeIcon, HistoryIcon, HouseIcon, LayoutGridIcon, PaletteIcon, ReceiptIcon, SettingsIcon, SparklesIcon, StarIcon, TagIcon, TicketPercentIcon, UsersIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "../icons.tsx";
import { useCommerce } from "../CommerceContext.tsx";

/** A core section, `app:<slug>` for a custom data app, or `mcp:<app id>[/<screen>]` for an installed app's page or screen. */
export type Section = "home" | "orders" | "customers" | "assistant" | "website" | "products" | "themes" | "apps" | "history" | "code" | "settings" | "setup" | "reviews" | "discounts" | `app:${string}` | `mcp:${string}`;

const core: { id: Section; label: string; icon: IconName }[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "orders", label: "Orders", icon: "receipt" },
  { id: "customers", label: "Customers", icon: "users" },
  { id: "assistant", label: "Assistant", icon: "inbox" },
  { id: "website", label: "Website", icon: "website" },
  { id: "products", label: "Products", icon: "tag" },
  { id: "discounts", label: "Discounts", icon: "tag" },
  { id: "reviews", label: "Reviews", icon: "star" },
  { id: "themes", label: "Themes", icon: "palette" },
  { id: "apps", label: "Apps", icon: "grid" },
];

/** Pinned to the bottom of the menu. */
const footer: { id: Section; label: string }[] = [
  { id: "history", label: "History" },
  { id: "code", label: "Code" },
  { id: "settings", label: "Settings" },
];

export function Menu(props: {
  storeName: string;
  storeIcon: string | null; // the store's icon or logo; initials when null
  apps: AppDef[];
  section: Section;
  unread: number;
  reviews: number | null; // reviews waiting for approval; null when reviews are off
  siteUrl: string | null;
  assistant: boolean; // the shopping assistant is on, so it gets its own section
  appScreens: { section: Section; label: string }[]; // installed apps' screens placed in the menu
  glowing: Section | null; // the section the assistant is changing right now
  onSelect: (s: Section) => void;
}) {  const commerce = useCommerce();

  // `trailing` is a separate control beside the row (a link can't live inside the row's button).
  const item = (id: Section, label: string, icon: React.ReactNode, badge?: number, trailing?: React.ReactNode, className?: string) => {
    // An app's page counts as Apps, unless its screen has its own menu row.
    const active = props.section === id || (id === "apps" && props.section.startsWith("mcp:") && !props.appScreens.some((s) => s.section === props.section));
    return (
      <li key={id} className={cn("relative", className)}>
        <button
          className={cn(
            "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm whitespace-nowrap text-sidebar-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-icon",
            active && "bg-background font-medium text-foreground shadow-[0_0_0_1px_var(--sidebar-border)] hover:bg-background [&>svg]:text-brand",
            trailing && "pr-10",
            props.glowing === id && "animate-[agent-glow_1.6s_ease-in-out_infinite] [&>svg]:text-brand",
          )}
          aria-current={active ? "page" : undefined}
          onClick={() => props.onSelect(id)}
        >
          {icon}
          <span className="truncate">{label}</span>
          {badge ? <Badge className="ml-auto h-5 min-w-5 px-1.5 tabular-nums">{badge}</Badge> : null}
        </button>
        {trailing}
      </li>
    );
  };

  return (
    <nav className="flex min-w-0 flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar px-3 py-4 max-[900px]:border-r-0 max-[900px]:border-b max-[900px]:py-3" aria-label="Sections">
      <div className="flex items-center gap-2.5 px-2 pb-4 max-[900px]:pb-3">
        {props.storeIcon ? (
          <img src={props.storeIcon} alt="" className="size-8 shrink-0 rounded-lg border bg-white object-contain p-0.5" />
        ) : (
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-neutral-900 text-xs font-semibold text-white">{initials(props.storeName)}</span>
        )}
        <span className="truncate text-sm font-semibold">{props.storeName}</span>
      </div>
      <ul className="grid list-none gap-0.5 p-0 max-[900px]:grid-flow-col max-[900px]:overflow-x-auto">
        {core.filter((c) => (c.id !== "assistant" || props.assistant) && (c.id !== "reviews" || props.reviews !== null) && (c.id !== "discounts" || commerce.capabilities.discountCodes)).map((c) => {
          const Glyph = coreIcons[c.id as keyof typeof coreIcons];
          return item(
            c.id,
            c.label,
            <Glyph />,
            c.id === "orders" ? props.unread : c.id === "reviews" ? (props.reviews ?? undefined) : undefined,
            c.id === "website" && props.siteUrl ? (
              <Button
                variant="ghost"
                size="icon-xs"
                asChild
                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <a href={props.siteUrl} target="_blank" rel="noreferrer" title="Open the live site" aria-label="Open the live site in a new tab">
                  <ExternalLinkIcon />
                </a>
              </Button>
            ) : undefined,
          );
        })}
        {props.appScreens.length > 0 && (
          <>
            <li role="presentation" className={groupHeading}>
              Apps
            </li>
            {props.appScreens.map((s) => item(s.section, s.label, <BlocksIcon />))}
          </>
        )}
        <li role="presentation" className={groupHeading}>
          Custom data
        </li>
        {props.apps.filter((a) => !a.managed).map((a) => item(`app:${a.slug}`, a.label, <Icon name={a.icon} />))}
        {props.apps.filter((a) => !a.managed).length === 0 && (
          <li role="presentation" className="px-2.5 text-xs leading-relaxed text-muted-foreground max-[900px]:hidden">
            Ask the assistant to keep track of something, like bookings or sign-ups.
          </li>
        )}
        {/* On narrow screens the menu is one scrolling row, so the footer's sections join it. */}
        {footer.map((f) => item(f.id, f.label, <FooterGlyph id={f.id} />, undefined, undefined, "min-[901px]:hidden"))}
      </ul>
      <ul className="mt-auto grid list-none grid-cols-[minmax(0,1fr)] gap-0.5 border-t border-sidebar-border p-0 pt-3 max-[900px]:hidden">
        {footer.map((f) => item(f.id, f.label, <FooterGlyph id={f.id} />))}
        <li className="mt-2 border-t border-sidebar-border px-2.5 pt-3">
          {props.siteUrl ? (
            <a href={props.siteUrl} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground" title="Open the live site">
              <GlobeIcon className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{props.siteUrl.replace(/^https?:\/\//, "")}</span>
            </a>
          ) : (
            <span className="text-xs text-muted-foreground">Not published yet</span>
          )}
        </li>
      </ul>
    </nav>
  );
}

const groupHeading =
  "mt-4 border-t border-sidebar-border px-2.5 pt-4 pb-1 text-[11px] font-medium tracking-wider text-muted-foreground uppercase max-[900px]:m-0 max-[900px]:self-center max-[900px]:border-t-0 max-[900px]:border-l max-[900px]:py-0 max-[900px]:whitespace-nowrap";

const coreIcons = {
  home: HouseIcon,
  orders: ReceiptIcon,
  customers: UsersIcon,
  assistant: SparklesIcon,
  website: GlobeIcon,
  products: TagIcon,
  reviews: StarIcon,
  discounts: TicketPercentIcon,
  themes: PaletteIcon,
  apps: LayoutGridIcon,
} as const;

function FooterGlyph({ id }: { id: Section }) {
  const Glyph = id === "history" ? HistoryIcon : id === "code" ? CodeXmlIcon : SettingsIcon;
  return <Glyph />;
}
