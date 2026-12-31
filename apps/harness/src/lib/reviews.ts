import type { AppDef, AppsRepo, FormsRepo } from "@opensell/data";
import { REVIEWS_APP, REVIEWS_FORM, type Site } from "@opensell/site";

/**
 * Built-in product reviews. Open Sell keeps them in a custom data app it manages (so they work
 * like any other data: the board, archiving, the assistant's record tools) and takes them in
 * through a website form, so they get the same checks as every form: required fields, a honeypot,
 * a rate limit and, when spam protection is on, Turnstile. Approved reviews are published to the
 * site (never the reviewer's email) and shown on their product's page.
 */
export const APPROVALS = ["Pending", "Approved", "Rejected"] as const;

export function reviewsAppDef(): AppDef {
  return {
    slug: REVIEWS_APP,
    label: "Reviews",
    labelSingular: "Review",
    icon: "star",
    managed: "reviews",
    fields: [
      { slug: "name", label: "Name", type: "string", required: true },
      { slug: "email", label: "Email", type: "string", widget: "email", required: true },
      { slug: "product", label: "Product", type: "string", widget: "product", required: true },
      { slug: "rating", label: "Rating", type: "select", options: ["5", "4", "3", "2", "1"], required: true },
      { slug: "title", label: "Title", type: "string" },
      { slug: "body", label: "Review", type: "text", required: true },
      { slug: "approval", label: "Approval", type: "select", options: [...APPROVALS], required: true },
    ],
    view: { type: "kanban", groupBy: "approval", titleField: "name", subtitleField: "title" },
    tiles: [{ label: "Waiting for approval", kind: "count", where: { field: "approval", equals: "Pending" } }],
    publish: { fields: ["name", "product", "rating", "title", "body"], where: [{ field: "approval", equals: "Approved" }], sort: "newest", limit: 500 },
  };
}

let applied: string | null = null;

/** Makes sure the reviews app and form match the settings. Cheap when nothing changed. */
export async function ensureReviews(apps: AppsRepo, forms: FormsRepo, settings: Site["reviews"]): Promise<void> {
  if (!settings.enabled) return;
  const key = JSON.stringify(settings);
  if (applied === key && (await apps.get(REVIEWS_APP))) return;
  const def = reviewsAppDef();
  if (await apps.get(REVIEWS_APP)) await apps.update(REVIEWS_APP, def, { system: true });
  else await apps.create(def);
  const form = {
    id: REVIEWS_FORM,
    app: REVIEWS_APP,
    fields: ["name", "email", "rating", "title", "body", "product"],
    fixed: { approval: settings.moderate ? "Pending" : "Approved" },
    submitLabel: "Post review",
    successMessage: settings.moderate ? "Thanks! Your review will appear once it's been checked." : "Thanks for your review!",
    addToCustomers: false,
    marketingConsent: null,
  };
  const current = await forms.get(REVIEWS_FORM);
  if (JSON.stringify(current) !== JSON.stringify({ ...form })) await forms.save(form);
  applied = key;
}
