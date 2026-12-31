/**
 * What the assistant is working on, so the app can open that screen and make it glow while the
 * change happens: the menu section, the item inside it (`key`: a page slug, product, record or
 * discount id) and, for website sections, the section's id (`anchor`). Read-only tools have none.
 */
export interface AgentFocus {
  section: string;
  key?: string;
  anchor?: string;
  label: string;
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const pageLabel = (slug: string | undefined) => (!slug || slug === "home" ? "the home page" : `the ${slug.replace(/-/g, " ")} page`);

export function focusFor(tool: string, input: unknown): AgentFocus | null {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const page = str(i.page) ?? str(i.slug);
  switch (tool) {
    case "update_website":
      return i.theme && Object.keys(i).length === 1 ? { section: "themes", label: "Changing the theme" } : { section: "website", label: "Updating the website" };
    case "create_page":
      return { section: "website", key: page, label: `Creating ${pageLabel(page)}` };
    case "update_page":
    case "delete_page":
      return { section: "website", key: page, label: `Editing ${pageLabel(page)}` };
    case "add_section":
      return { section: "website", key: page, label: `Adding to ${pageLabel(page)}` };
    case "update_section":
    case "move_section":
    case "remove_section":
      return { section: "website", key: page, anchor: str(i.id), label: `Editing ${pageLabel(page)}` };
    case "create_product":
      return { section: "products", label: "Creating a product" };
    case "update_product":
      return { section: "products", key: str(i.product_id), label: "Updating a product" };
    case "set_stock":
      return { section: "products", label: "Updating stock" };
    case "generate_image":
      if (str(i.product_id)) return { section: "products", key: str(i.product_id), label: "Making a product photo" };
      if (i.use_as_logo || i.use_as_favicon) return { section: "settings", label: "Making your logo" };
      return null; // the image lands wherever the next tool puts it
    case "mark_order_shipped":
      return { section: "orders", key: str(i.order), label: "Updating an order" };
    case "create_discount":
      return { section: "discounts", label: "Creating a discount code" };
    case "set_discount_active":
      return { section: "discounts", key: str(i.id), label: "Updating a discount code" };
    case "create_app":
    case "update_app":
      return page ? { section: `app:${page}`, label: tool === "create_app" ? "Building an app" : "Updating an app" } : null;
    case "add_record":
    case "archive_records":
    case "add_records_to_customers":
      return str(i.app) ? { section: `app:${i.app}`, label: "Updating records" } : null;
    case "update_record":
    case "delete_record":
      return str(i.app) ? { section: `app:${i.app}`, key: str(i.id), label: "Updating a record" } : null;
    default:
      return null;
  }
}
