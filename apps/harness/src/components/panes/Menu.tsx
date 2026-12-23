import type { AppDef } from "@opensell/data";
import { initials } from "../../lib/client.ts";
import { Icon, type IconName } from "../icons.tsx";

/** A core section, or `app:<slug>` for a custom app. */
export type Section = "home" | "orders" | "customers" | "website" | "products" | "themes" | "apps" | "history" | "settings" | `app:${string}`;

const core: { id: Section; label: string; icon: IconName }[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "orders", label: "Orders", icon: "receipt" },
  { id: "customers", label: "Customers", icon: "users" },
  { id: "website", label: "Website", icon: "website" },
  { id: "products", label: "Products", icon: "tag" },
  { id: "themes", label: "Themes", icon: "palette" },
  { id: "apps", label: "Apps", icon: "grid" },
  { id: "history", label: "History", icon: "history" },
  { id: "settings", label: "Settings", icon: "settings" },
];

export function Menu(props: {
  storeName: string;
  apps: AppDef[];
  section: Section;
  unread: number;
  siteUrl: string | null;
  onSelect: (s: Section) => void;
}) {
  // `trailing` is a separate control beside the row (a link can't live inside the row's button).
  const item = (id: Section, label: string, icon: IconName, badge?: number, trailing?: React.ReactNode) => (
    <li key={id} className={trailing ? "has-trailing" : undefined}>
      <button className="menu-item" aria-current={props.section === id ? "page" : undefined} onClick={() => props.onSelect(id)}>
        <Icon name={icon} />
        <span>{label}</span>
        {badge ? <span className="badge">{badge}</span> : null}
      </button>
      {trailing}
    </li>
  );

  return (
    <nav className="menu" aria-label="Sections">
      <div className="menu-store">
        <span className="avatar">{initials(props.storeName)}</span>
        <span className="menu-store-name">{props.storeName}</span>
      </div>
      <ul>
        {core.map((c) =>
          item(
            c.id,
            c.label,
            c.icon,
            c.id === "orders" ? props.unread : undefined,
            c.id === "website" && props.siteUrl ? (
              <a className="menu-trailing" href={props.siteUrl} target="_blank" rel="noreferrer" title="Open the live site" aria-label="Open the live site in a new tab">
                <Icon name="external" size={16} />
              </a>
            ) : undefined,
          ),
        )}
        <li className="menu-heading" role="presentation">
          Custom data
        </li>
        {props.apps.map((a) => item(`app:${a.slug}`, a.label, a.icon))}
        {props.apps.length === 0 && (
          <li className="menu-empty" role="presentation">
            Ask the assistant to keep track of something, like bookings or sign-ups.
          </li>
        )}
      </ul>
    </nav>
  );
}
