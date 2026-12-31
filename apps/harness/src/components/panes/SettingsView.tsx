import { useEffect, useRef, useState } from "react";
import { useCommerce } from "../CommerceContext.tsx";
import type { Brand as BrandSettings, Site } from "@opensell/site";
import { MonitorIcon, MoonIcon, RotateCcwIcon, SaveIcon, SunIcon, Trash2Icon, UploadIcon, XIcon } from "lucide-react";
import { getAppearance, setAppearance, type Appearance } from "../../lib/appearance.ts";
import { ButtonGroup } from "@/components/ui/button-group";
import { api, REQUEST_HEADER } from "../../lib/client.ts";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KeysSettings } from "./KeysSettings.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { GitHubSync } from "./GitHubSync.tsx";
import { LanguagePicker, MainLanguageSelect, TranslationStatus, type LanguageOption } from "./LanguageSettings.tsx";

type CartSettings = Site["cart"];
type ColorKey = Exclude<keyof BrandSettings, "radius">;
type Radius = BrandSettings["radius"];

interface Data {
  store: {
    title: string | null;
    tagline: string | null;
    logo?: { url: string | null; alt: string } | null;
    favicon: { url: string; custom: boolean };
    email: string | null;
    social: string[];
    aiCrawlers: "allow" | "block";
  };
  brand: BrandSettings;
  cart: CartSettings;
  shippingCountries: string[];
  thankYou: Site["thankYou"];
  reviews: Site["reviews"];
  wishlist: Site["wishlist"];
  languages: Site["languages"];
  languageOptions: LanguageOption[];
  turnstile: { enabled: boolean; ready: boolean; managed: boolean; published: boolean; host: string | null };
  assistant: Site["assistant"] & { key: "own" | "app" | null };
  theme: {
    id: string;
    name: string;
    preview: Record<string, string | number | boolean>;
  } | null;
}

const colorRows: {
  key: ColorKey;
  label: string;
  hint: string;
  preview: string;
}[] = [
  {
    key: "primary",
    label: "Buttons",
    hint: "Main buttons and key highlights",
    preview: "brand",
  },
  {
    key: "primaryText",
    label: "Button text",
    hint: "Text on buttons",
    preview: "onBrand",
  },
  {
    key: "accent",
    label: "Accent",
    hint: "Small labels, stars, progress bars",
    preview: "accent",
  },
  {
    key: "background",
    label: "Background",
    hint: "Page background",
    preview: "bg",
  },
  {
    key: "surface",
    label: "Surfaces",
    hint: "Quiet panels and image backgrounds",
    preview: "surface",
  },
  { key: "text", label: "Text", hint: "Main text colour", preview: "text" },
];

/** Store settings, saved together with one button. Everything here can also be changed by asking the assistant. */
export function SettingsView({ onSaved }: { onSaved: () => void }) {
  const commerce = useCommerce();
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [saves, setSaves] = useState(0);

  const load = async () => {
    const d = await api<Data>("/api/settings");
    setData(d);
    setDraft(toDraft(d));
  };
  useEffect(() => {
    load().catch((e) => setError(String(e)));
  }, []);

  const dirty =
    data && draft
      ? JSON.stringify(toDraft(data)) !== JSON.stringify(draft)
      : false;

  async function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!data || !draft) return;
    setError(null);
    setStatus("saving");
    try {
      const body = {
        store: {
          title: draft.title,
          tagline: draft.tagline,
          email: draft.email.trim() || null,
          social: draft.social.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean),
          aiCrawlers: draft.aiCrawlers,
        },
        brand: { ...draft.colors, radius: draft.radius },
        cart: { ...draft.cart, freeShippingThreshold: draft.goalOn ? Math.round(Number(draft.goal) * 100) : null, shipTo: draft.shipOn ? draft.cart.shipTo : [] },
        thankYou: draft.thankYou,
        reviews: draft.reviews,
        wishlist: draft.wishlist,
        languages: draft.languages,
        assistant: { ...draft.assistant, dailyLimit: Math.max(1, Math.round(Number(draft.assistant.dailyLimit) || 1)) },
      };
      await api("/api/settings", {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      await load();
      setSaves((n) => n + 1);
      setStatus("saved");
      setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2500);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus("idle");
    }
  }

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  return (
    <form onSubmit={save} className="pb-4 [&>*:not(header)]:max-w-3xl">
      <PageHeader
        title="Settings"
        note={data && draft ? (status === "saved" ? "Saved" : dirty ? "Unsaved changes" : undefined) : undefined}
        actions={
          data &&
          draft && (
            <>
              {dirty && (
                <Button type="button" variant="outline" onClick={() => setDraft(toDraft(data))} disabled={status === "saving"}>
                  <RotateCcwIcon /> Discard
                </Button>
              )}
              <Button type="submit" variant="outline" disabled={!dirty || status === "saving"}>
                <SaveIcon /> {status === "saving" ? "Saving…" : "Save changes"}
              </Button>
            </>
          )
        }
      />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {data && draft && (
        <Tabs defaultValue="store">
          <TabsList className="mb-4">
            <TabsTrigger value="store">Store</TabsTrigger>
            <TabsTrigger value="brand">Brand</TabsTrigger>
            <TabsTrigger value="cart">Cart</TabsTrigger>
            <TabsTrigger value="shopping">Reviews & wishlist</TabsTrigger>
            <TabsTrigger value="languages">{commerce.capabilities.localCurrency ? "Languages & currency" : "Languages"}</TabsTrigger>
            <TabsTrigger value="assistant">Assistant</TabsTrigger>
            <TabsTrigger value="keys">Keys</TabsTrigger>
            <TabsTrigger value="github">GitHub</TabsTrigger>
            <TabsTrigger value="app">App</TabsTrigger>
          </TabsList>
          <TabsContent value="store">
            <Section title="Store" description="Shown in your site's header and footer, and here in Open Sell.">
              <Row label="Logo" hint="Replaces the store name in your site's header. Ask the assistant to design one.">
                <Logo data={data} onChange={() => load().then(onSaved)} />
              </Row>
              <Row label="Browser icon" hint="Shown in browser tabs and bookmarks, and on phones' home screens. A square image works best. Without one, your store's initial is used. The assistant can design one.">
                <Favicon data={data} onChange={() => load().then(onSaved)} />
              </Row>
              <Row label="Store name" htmlFor="set-title">
                <Input id="set-title" value={draft.title} onChange={(e) => set({ title: e.target.value })} required />
              </Row>
              <Row label="Tagline" htmlFor="set-tagline" hint="A short line about what you sell.">
                <Input id="set-tagline" value={draft.tagline} onChange={(e) => set({ tagline: e.target.value })} />
              </Row>
              <Row label="Contact email" htmlFor="set-email" hint="For customers, and for AI assistants answering questions about orders.">
                <Input id="set-email" type="email" value={draft.email} onChange={(e) => set({ email: e.target.value })} placeholder="hello@yourstore.com" />
              </Row>
              <Row label="Social profiles" htmlFor="set-social" hint="Links to your Instagram, TikTok and so on, separated by spaces. Helps search engines and AI know it's your business.">
                <Input id="set-social" value={draft.social} onChange={(e) => set({ social: e.target.value })} placeholder="https://instagram.com/yourstore" />
              </Row>
            </Section>
            <div className="h-4" />
            <Section title="Search, AI and security" description="Your site always includes structured product data, a sitemap and files that help AI assistants (llms.txt, agents.md), and refuses requests from other sites.">
              <SpamProtection data={data} onChange={() => load().then(onSaved)} />
              <SwitchRow
                id="set-ai"
                label="Let AI assistants read your site"
                hint="ChatGPT, Claude, Perplexity and others can then recommend your products and link shoppers to them. Turn off to ask their crawlers to stay away. Search engines like Google are always allowed."
                checked={draft.aiCrawlers === "allow"}
                onChange={(v) => set({ aiCrawlers: v ? "allow" : "block" })}
              />
            </Section>
          </TabsContent>
          <TabsContent value="brand">
            <BrandSection data={data} draft={draft} set={set} />
          </TabsContent>
          <TabsContent value="cart" className="space-y-4">
            <CartSection draft={draft} set={set} countries={data.shippingCountries} />
            <Section title="After checkout" description="The page shoppers land on once they've paid. Their order summary appears below your message.">
              <Row label="Heading" htmlFor="set-ty-heading">
                <Input id="set-ty-heading" value={draft.thankYou.heading} onChange={(e) => set({ thankYou: { ...draft.thankYou, heading: e.target.value } })} />
              </Row>
              <Row label="Message" htmlFor="set-ty-message" hint="What happens next: when it ships, how to get in touch.">
                <Textarea id="set-ty-message" value={draft.thankYou.message} onChange={(e) => set({ thankYou: { ...draft.thankYou, message: e.target.value } })} />
              </Row>
            </Section>
          </TabsContent>
          <TabsContent value="shopping" className="space-y-4">
            <Section title="Reviews" description="Shoppers rate and review products on each product page. Approved reviews show there with stars, and add star ratings to search results.">
              <SwitchRow id="set-reviews" label="Product reviews" hint="Stars, reviews and a review form on every product page." checked={draft.reviews.enabled} onChange={(v) => set({ reviews: { ...draft.reviews, enabled: v } })} />
              {draft.reviews.enabled && (
                <>
                  <SwitchRow
                    id="set-reviews-moderate"
                    label="Approve reviews before they show"
                    hint="New reviews wait in Reviews until you approve them. Off: they show straight away (you can still reject them)."
                    checked={draft.reviews.moderate}
                    onChange={(v) => set({ reviews: { ...draft.reviews, moderate: v } })}
                  />
                  <Row label="Heading" htmlFor="set-reviews-heading">
                    <Input id="set-reviews-heading" value={draft.reviews.heading} onChange={(e) => set({ reviews: { ...draft.reviews, heading: e.target.value } })} />
                  </Row>
                  <Row label="Spam protection" hint="Reviews go through the same checks as your other forms: a hidden trap for bots, 5 a minute per visitor and, when it's on, Cloudflare Turnstile.">
                    <p className="text-sm">
                      {data.turnstile.enabled ? "Turnstile is on: every review is checked." : "Turnstile is off. Turn it on in Store → Search, AI and security to check every review."}
                    </p>
                  </Row>
                </>
              )}
            </Section>
            <Section title="Wishlist" description="Shoppers save products for later with a heart. It opens from the header in a panel like the cart, and stays on their device (there are no shopper accounts).">
              <SwitchRow id="set-wishlist" label="Wishlist" checked={draft.wishlist.enabled} onChange={(v) => set({ wishlist: { ...draft.wishlist, enabled: v } })} />
              {draft.wishlist.enabled && (
                <Row label="Name" htmlFor="set-wishlist-label" hint="What it's called on your site, e.g. Wishlist, Saved or Favourites.">
                  <Input id="set-wishlist-label" value={draft.wishlist.label} onChange={(e) => set({ wishlist: { ...draft.wishlist, label: e.target.value } })} />
                </Row>
              )}
            </Section>
          </TabsContent>
          <TabsContent value="languages" className="space-y-4">
            <Section title="Languages" description="Offer your site in more languages. Each one is a full copy of your site at its own address (yourstore.com/fr/…), with a language menu in the header. Checkout and the shopping assistant follow the shopper's language.">
              <Row label="Your site's language" htmlFor="set-lang-main" hint="The language you write your pages, products and settings in.">
                <MainLanguageSelect value={draft.languages} options={data.languageOptions} onChange={(languages) => set({ languages })} />
              </Row>
              <Row label="Other languages" hint="Shoppers can switch to these. Search engines show each shopper the right one.">
                <LanguagePicker value={draft.languages} options={data.languageOptions} onChange={(languages) => set({ languages })} />
              </Row>
              <SwitchRow
                id="set-lang-auto"
                label="Translate automatically"
                hint="New and changed text is translated by AI before it goes live. Off: only when you press Translate now; text without a translation shows in your site's language."
                checked={draft.languages.auto}
                onChange={(auto) => set({ languages: { ...draft.languages, auto } })}
              />
              <TranslationStatus version={saves} />
            </Section>
            {commerce.capabilities.localCurrency && (
              <Section title="Currency" description="Your site shows prices in your store's currency. Stripe can let shoppers abroad pay in theirs.">
                <SwitchRow
                  id="set-local-currency"
                  label="Let shoppers pay in their own currency"
                  hint="Stripe Adaptive Pricing: at checkout, shoppers in other countries see the price and pay in their local currency, converted at Stripe's rate. You're still paid in your currency. The cart tells shoppers they can."
                  checked={draft.cart.localCurrency}
                  onChange={(localCurrency) => set({ cart: { ...draft.cart, localCurrency } })}
                />
              </Section>
            )}
          </TabsContent>
          <TabsContent value="assistant">
            <AssistantSection data={data} draft={draft} set={set} onKeyChange={() => load().then(onSaved)} />
          </TabsContent>
          <TabsContent value="keys">
            <KeysSettings onSaved={() => onSaved()} />
          </TabsContent>
          <TabsContent value="github">
            <GitHubSync storeName={data.store.title ?? "my"} onPulled={() => load().then(onSaved)} />
          </TabsContent>
          <TabsContent value="app">
            <AppSection />
          </TabsContent>
        </Tabs>
      )}
    </form>
  );
}

interface Draft {
  title: string;
  tagline: string;
  email: string;
  social: string;
  aiCrawlers: "allow" | "block";
  colors: Record<ColorKey, string | null>;
  radius: Radius;
  cart: CartSettings;
  thankYou: Site["thankYou"];
  assistant: Site["assistant"];
  reviews: Site["reviews"];
  wishlist: Site["wishlist"];
  languages: Site["languages"];
  goalOn: boolean;
  goal: string;
  shipOn: boolean;
}

function toDraft(d: Data): Draft {
  return {
    title: d.store.title ?? "",
    tagline: d.store.tagline ?? "",
    email: d.store.email ?? "",
    social: d.store.social.join(" "),
    aiCrawlers: d.store.aiCrawlers,
    colors: { primary: d.brand.primary, primaryText: d.brand.primaryText, accent: d.brand.accent, background: d.brand.background, surface: d.brand.surface, text: d.brand.text },
    radius: d.brand.radius,
    cart: d.cart,
    thankYou: d.thankYou,
    reviews: d.reviews,
    wishlist: d.wishlist,
    languages: d.languages,
    assistant: { enabled: d.assistant.enabled, name: d.assistant.name, greeting: d.assistant.greeting, instructions: d.assistant.instructions, model: d.assistant.model, dailyLimit: d.assistant.dailyLimit },
    goalOn: d.cart.freeShippingThreshold != null,
    goal: d.cart.freeShippingThreshold ? String(d.cart.freeShippingThreshold / 100) : "100",
    shipOn: d.cart.shipTo.length > 0,
  };
}

function Section(props: { title: string; description: string; children: React.ReactNode }) {
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-5">
        <CardTitle>{props.title}</CardTitle>
        <CardDescription>{props.description}</CardDescription>
      </CardHeader>
      <CardContent className="divide-y px-6">{props.children}</CardContent>
    </Card>
  );
}

/** A label (and hint) on the left, its control on the right; stacks on narrow panes. */
function Row(props: { label: string; hint?: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="grid items-center gap-x-6 gap-y-2 py-4 @[560px]:grid-cols-[200px_minmax(0,1fr)]">
      <div className="space-y-1">
        <Label htmlFor={props.htmlFor}>{props.label}</Label>
        {props.hint && <p className="text-xs leading-relaxed text-muted-foreground">{props.hint}</p>}
      </div>
      <div className="min-w-0">{props.children}</div>
    </div>
  );
}

function SwitchRow(props: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="space-y-1">
        <Label htmlFor={props.id}>{props.label}</Label>
        {props.hint && <p className="text-xs leading-relaxed text-muted-foreground">{props.hint}</p>}
      </div>
      <Switch id={props.id} checked={props.checked} onCheckedChange={props.onChange} />
    </div>
  );
}

/** Logo changes apply straight away (they're files, not form fields). Designing one is the assistant's job. */
function Logo({ data, onChange }: { data: Data; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const logo = data.store.logo;

  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await action();
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  const upload = (file: File) =>
    run("upload", async () => {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch("/api/settings/logo", {
        headers: REQUEST_HEADER,
        method: "POST",
        body: form,
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Upload failed");
    });

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="grid h-20 w-40 place-items-center rounded-lg border bg-white p-3 text-center text-sm font-semibold text-neutral-900 [background-image:radial-gradient(#e5e5e5_1px,transparent_1px)] [background-size:12px_12px]">
        {logo?.url ? <img src={logo.url} alt={logo.alt} className="max-h-full max-w-full object-contain" /> : <span>{data.store.title || "Your store"}</span>}
      </div>
      <ButtonGroup>
        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => fileInput.current?.click()}>
          <UploadIcon /> {busy === "upload" ? "Uploading…" : logo ? "Replace" : "Upload"}
        </Button>
        {logo && (
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => run("remove", () => api("/api/settings/logo", { method: "DELETE" }))}>
            <Trash2Icon /> Remove
          </Button>
        )}
      </ButtonGroup>
      <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      {error && <p className="w-full text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Cloudflare Turnstile on website forms. Applies straight away (creates the widget, then republishes). */
function SpamProtection({ data, onChange }: { data: Data; onChange: () => void }) {
  const t = data.turnstile;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ownKeys, setOwnKeys] = useState(false);
  const [siteKey, setSiteKey] = useState("");
  const [secret, setSecret] = useState("");

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/settings/turnstile", { method: "POST", body: JSON.stringify(body) });
      setOwnKeys(false);
      setSecret("");
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="py-4">
      <div className="flex items-center justify-between gap-6">
        <div className="space-y-1">
          <Label htmlFor="set-turnstile">Spam protection for forms</Label>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Cloudflare Turnstile checks that sign-ups come from people. Most visitors never see it; at most they tick a box, never a puzzle.
            {t.enabled && t.ready && t.host ? ` On for ${t.host}.` : !t.published ? " Publish your website first." : ""}
          </p>
        </div>
        <Switch id="set-turnstile" checked={t.enabled} disabled={busy || (!t.published && !t.enabled)} onCheckedChange={(v) => send({ enabled: v })} />
      </div>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {t.published && (
        <div className="mt-3">
          {!ownKeys ? (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setOwnKeys(true)}>
              {t.ready && !t.managed ? "Change your Turnstile keys" : "Use your own Turnstile keys"}
            </Button>
          ) : (
            <div className="grid gap-2 rounded-lg border bg-muted/40 p-3 @[560px]:grid-cols-[1fr_1fr_auto]">
              <Input value={siteKey} onChange={(e) => setSiteKey(e.target.value)} placeholder="Site key" aria-label="Turnstile site key" />
              <Input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Secret key" type="password" autoComplete="off" aria-label="Turnstile secret key" />
              <Button type="button" variant="outline" size="sm" className="h-9" disabled={busy || siteKey.trim().length < 10 || secret.trim().length < 10} onClick={() => send({ enabled: true, siteKey, secret })}>
                Save keys
              </Button>
              <p className="text-xs text-muted-foreground @[560px]:col-span-3">From Cloudflare → Turnstile → Add widget, with your site's address as the hostname.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The browser-tab icon, shown in a mock tab. Like the logo, changes apply straight away. */
function Favicon({ data, onChange }: { data: Data; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const icon = data.store.favicon;

  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await action();
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  const upload = (file: File) =>
    run("upload", async () => {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch("/api/settings/favicon", { method: "POST", body: form, headers: REQUEST_HEADER });
      if (!res.ok) throw new Error((await res.json()).error ?? "Upload failed");
    });

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex h-10 w-56 items-center gap-2 rounded-t-lg border border-b-0 bg-muted/60 px-3" aria-label="Browser tab preview">
        <img src={icon.url} alt="" className="size-4 shrink-0 rounded-[3px]" />
        <span className="truncate text-xs">{data.store.title || "Your store"}</span>
      </div>
      <ButtonGroup>
        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => fileInput.current?.click()}>
          <UploadIcon /> {busy === "upload" ? "Uploading…" : icon.custom ? "Replace" : "Upload"}
        </Button>
        {icon.custom && (
          <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => run("remove", () => api("/api/settings/favicon", { method: "DELETE" }))}>
            <Trash2Icon /> Use initial
          </Button>
        )}
      </ButtonGroup>
      <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      {error && <p className="w-full text-xs text-destructive">{error}</p>}
    </div>
  );
}

const isHex = (v: string) => /^#[0-9a-f]{6}$/i.test(v);
const RADIUS_PX: Record<NonNullable<Radius>, number> = { none: 0, small: 4, medium: 8, large: 16, full: 20 };

function BrandSection({
  data,
  draft,
  set,
}: {
  data: Data;
  draft: Draft;
  set: (p: Partial<Draft>) => void;
}) {
  const shown = (row: (typeof colorRows)[number]) =>
    draft.colors[row.key] ??
    String(data.theme?.preview[row.preview] ?? "#000000");
  const color = (key: ColorKey) => shown(colorRows.find((r) => r.key === key)!);
  const setColor = (key: ColorKey, value: string | null) =>
    set({ colors: { ...draft.colors, [key]: value } });
  const radius = draft.radius ? RADIUS_PX[draft.radius] : Number(data.theme?.preview.radius ?? 14);
  return (
    <Section title="Brand" description={`Colours and corners layered on your theme${data.theme ? ` (${data.theme.name})` : ""}. Anything left on the theme default follows the theme.`}>
      <div className="py-5">
        <div className="flex flex-wrap items-center gap-6 rounded-xl border p-5" style={{ background: color("background"), color: color("text") }} aria-label="Preview">
          <div className="relative flex w-44 flex-col gap-1 p-3.5 shadow-md" style={{ background: color("surface"), borderRadius: radius }}>
            <span className="absolute top-3 left-3 px-2 py-0.5 text-[10px] font-bold text-white" style={{ background: color("accent"), borderRadius: Math.min(radius, 99) }}>
              New
            </span>
            <strong className="mt-5 text-sm">Everyday Runner</strong>
            <span className="text-xs opacity-75">$120</span>
            <span className="mt-2 py-1.5 text-center text-xs font-semibold" style={{ background: color("primary"), color: color("primaryText"), borderRadius: Math.min(radius, 99) }}>
              Add to cart
            </span>
          </div>
          <p className="max-w-56 text-xs opacity-70">A preview with your colours. Save to see them on your site.</p>
        </div>
        <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5">
          {colorRows.map((row) => {
            const value = draft.colors[row.key];
            const hex = shown(row);
            return (
              <div key={row.key} className="flex flex-col overflow-hidden rounded-lg border bg-card">
                <label className="relative h-12 cursor-pointer border-b" style={{ background: hex }}>
                  <input type="color" className="absolute inset-0 size-full cursor-pointer opacity-0" value={isHex(hex) ? hex : "#000000"} onChange={(e) => setColor(row.key, e.target.value)} aria-label={`${row.label} colour`} />
                </label>
                <div className="space-y-0.5 px-3 pt-2.5">
                  <p className="text-sm font-medium">{row.label}</p>
                  <p className="text-xs leading-snug text-muted-foreground">{row.hint}</p>
                </div>
                <div className="mt-auto flex items-center justify-between px-3 pt-2 pb-2.5">
                  <code className="font-mono text-[11px] text-muted-foreground">{hex.toUpperCase()}</code>
                  {value ? (
                    <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setColor(row.key, null)}>
                      Reset
                    </Button>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">Theme</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <Row label="Corner rounding" hint={draft.radius === null ? "Following the theme." : undefined}>
        <ToggleGroup type="single" variant="outline" value={draft.radius ?? "theme"} onValueChange={(v) => v && set({ radius: v === "theme" ? null : (v as Radius) })}>
          <ToggleGroupItem value="theme" className="px-3">
            Theme
          </ToggleGroupItem>
          {(["none", "small", "medium", "large", "full"] as const).map((r) => (
            <ToggleGroupItem key={r} value={r} className="px-3 capitalize">
              {r}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
    </Section>
  );
}

function CartSection({
  draft,
  set,
  countries,
}: {
  draft: Draft;
  set: (p: Partial<Draft>) => void;
  countries: string[];
}) {
  const c = draft.cart;
  const commerce = useCommerce();
  const setCart = <K extends keyof CartSettings>(k: K, v: CartSettings[K]) =>
    set({ cart: { ...c, [k]: v } });
  // Turning it on starts with the merchant's own country (from the browser), which is usually where they ship.
  const home = new Intl.Locale(navigator.language).maximize().region;
  const toggleShipping = (on: boolean) =>
    set({ shipOn: on, ...(on && c.shipTo.length === 0 && home && countries.includes(home) ? { cart: { ...c, shipTo: [home] } } : {}) });
  return (
    <Section title="Cart" description="The bag that slides out on your site.">
      <SwitchRow
        id="set-ship-on"
        label="Ask for a shipping address"
        hint={
          commerce.capabilities.shippingCountries
            ? "Checkout asks where to send the order, in the countries you ship to. Products marked as not shipped (services, downloads) don't ask."
            : `Checkout asks where to send the order. ${commerce.label} can't limit it to certain countries. Products marked as not shipped (services, downloads) don't ask.`
        }
        checked={draft.shipOn}
        onChange={toggleShipping}
      />
      {draft.shipOn && commerce.capabilities.shippingCountries && (
        <div className="-mx-6 bg-muted/40 px-6">
          <Row label="Ship to" hint="Shoppers elsewhere can't check out an order that ships.">
            <ShipTo value={c.shipTo} countries={countries} onChange={(v) => setCart("shipTo", v)} />
          </Row>
        </div>
      )}
      <SwitchRow
        id="set-goal-on"
        label="Free-shipping goal"
        hint={`Shows shoppers how close they are. Apply the actual free shipping in your ${commerce.label} shipping settings.`}
        checked={draft.goalOn}
        onChange={(v) => set({ goalOn: v })}
      />
      {draft.goalOn && (
        <div className="-mx-6 divide-y bg-muted/40 px-6">
          <Row label="Free shipping over" htmlFor="set-goal">
            <div className="relative max-w-40">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">$</span>
              <Input id="set-goal" className="pl-7" type="number" min="1" step="1" value={draft.goal} onChange={(e) => set({ goal: e.target.value })} />
            </div>
          </Row>
          <Row label="While short of it" htmlFor="set-goal-msg" hint="{amount} is what's left to spend, {threshold} the goal.">
            <Input id="set-goal-msg" value={c.freeShippingMessage} onChange={(e) => setCart("freeShippingMessage", e.target.value)} />
          </Row>
          <Row label="Once reached" htmlFor="set-goal-done">
            <Input id="set-goal-done" value={c.freeShippingReachedMessage} onChange={(e) => setCart("freeShippingReachedMessage", e.target.value)} />
          </Row>
        </div>
      )}
      <Row label="Cart title" htmlFor="set-cart-title">
        <Input id="set-cart-title" value={c.title} onChange={(e) => setCart("title", e.target.value)} />
      </Row>
      <Row label="Checkout button" htmlFor="set-checkout">
        <Input id="set-checkout" value={c.checkoutLabel} onChange={(e) => setCart("checkoutLabel", e.target.value)} />
      </Row>
      <Row label="Small print" htmlFor="set-note" hint="Under the subtotal.">
        <Input id="set-note" value={c.note} onChange={(e) => setCart("note", e.target.value)} />
      </Row>
      <Row label="When the cart is empty" htmlFor="set-empty">
        <Input id="set-empty" value={c.emptyText} onChange={(e) => setCart("emptyText", e.target.value)} />
      </Row>
      <SwitchRow id="set-open-on-add" label="Open when something is added" checked={c.openOnAdd} onChange={(v) => setCart("openOnAdd", v)} />
      {commerce.capabilities.discountCodes && (
        <SwitchRow
          id="set-discount-codes"
          label="Discount codes at checkout"
          hint={`Checkout shows a box for codes you've made in Discounts (or in ${commerce.label}).`}
          checked={c.discountCodes}
          onChange={(v) => setCart("discountCodes", v)}
        />
      )}
    </Section>
  );
}

/** The countries checkout ships to: a chip per country, and a list to add more (type a letter to jump). */
function ShipTo({ value, countries, onChange }: { value: string[]; countries: string[]; onChange: (v: string[]) => void }) {
  const names = new Intl.DisplayNames(undefined, { type: "region" });
  const name = (code: string) => names.of(code) ?? code;
  const byName = (a: string, b: string) => name(a).localeCompare(name(b));
  const rest = countries.filter((code) => !value.includes(code)).sort(byName);
  return (
    <div className="space-y-3">
      {value.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {[...value].sort(byName).map((code) => (
            <Badge key={code} variant="outline" className="gap-1 bg-background py-1 pr-1 pl-2 font-normal">
              {name(code)}
              <button type="button" className="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Remove ${name(code)}`} onClick={() => onChange(value.filter((v) => v !== code))}>
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      ) : (
        <p className="text-sm text-amber-700">Add at least one country, or checkout won't ask for an address.</p>
      )}
      {rest.length > 0 && (
        <Select value="" onValueChange={(code) => onChange([...value, code])}>
          <SelectTrigger className="w-full max-w-64 bg-background">
            <SelectValue placeholder="Add a country" />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {rest.map((code) => (
              <SelectItem key={code} value={code}>
                {name(code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

/** Settings for Open Sell itself (not the store). Applied straight away, for this browser only. */
/**
 * The storefront's shopping assistant: a chat on every page of the site that answers questions
 * about the store, using an OpenRouter model. Settings save with the page; the key saves on its own.
 */
function AssistantSection({ data, draft, set, onKeyChange }: { data: Data; draft: Draft; set: (p: Partial<Draft>) => void; onKeyChange: () => void }) {
  const a = draft.assistant;
  const put = (patch: Partial<Draft["assistant"]>) => set({ assistant: { ...a, ...patch } });
  const [info, setInfo] = useState<{ source: "own" | "app" | null; limit?: number | null; usage?: number | null; error?: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const source = data.assistant.key;

  useEffect(() => {
    api<typeof info>("/api/settings/assistant-key").then(setInfo).catch(() => setInfo(null));
  }, [source]);

  async function saveKey(value: string | null) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/settings/assistant-key", { method: "POST", body: JSON.stringify({ key: value }) });
      setEditing(false);
      setKey("");
      onKeyChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const dollars = (n: number) => `$${n.toFixed(2)}`;
  const spend = info && info.usage != null ? `${dollars(info.usage)} spent${info.limit != null ? ` of a ${dollars(info.limit)} limit` : ", no limit set"}` : null;

  return (
    <Section title="Shopping assistant" description="A chat on your website that answers shoppers' questions about your products, sizes, shipping and returns, and can add things to their cart. It only talks about your store.">
      <SwitchRow
        id="set-assistant"
        label="Show the assistant on your site"
        hint={source ? "Shoppers see a button in the corner of every page. Try it in your site's preview after saving." : "Add an OpenRouter key below first."}
        checked={a.enabled}
        onChange={(v) => put({ enabled: v })}
      />
      <Row label="OpenRouter key" hint="Pays for the assistant's answers. A key just for your store, with a credit limit, keeps spending in check.">
        <div className="space-y-2">
          <p className="text-sm">
            {source === "own" ? "Using your store's own key." : source === "app" ? "Using Open Sell's OpenRouter key." : "No key yet."}
            {spend && <span className="text-muted-foreground"> {spend}.</span>}
            {info?.error && <span className="text-destructive"> {info.error}.</span>}
          </p>
          {editing ? (
            <div className="flex gap-2">
              <Input value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-or-…" type="password" autoComplete="off" aria-label="OpenRouter key" />
              <ButtonGroup>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                <Button type="button" variant="outline" disabled={busy || !key.trim()} onClick={() => saveKey(key.trim())}>
                  {busy ? "Checking…" : "Save key"}
                </Button>
              </ButtonGroup>
            </div>
          ) : (
            <ButtonGroup>
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                {source === "own" ? "Change key" : "Add your store's own key"}
              </Button>
              {source === "own" && (
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => saveKey(null)}>
                  Remove
                </Button>
              )}
            </ButtonGroup>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
          <p className="text-xs text-muted-foreground">
            Make one at{" "}
            <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer" className="underline underline-offset-2">
              openrouter.ai/settings/keys
            </a>
            .
          </p>
        </div>
      </Row>
      <Row label="Name" htmlFor="set-as-name" hint="On the chat button and at the top of the chat.">
        <Input id="set-as-name" value={a.name} maxLength={40} onChange={(e) => put({ name: e.target.value })} />
      </Row>
      <Row label="Greeting" htmlFor="set-as-greeting" hint="The first message shoppers see.">
        <Textarea id="set-as-greeting" value={a.greeting} maxLength={300} onChange={(e) => put({ greeting: e.target.value })} />
      </Row>
      <Row label="Things it should know" htmlFor="set-as-notes" hint="Sizing tips, how you'd like it to talk, what to recommend. It already knows your products and pages.">
        <Textarea id="set-as-notes" value={a.instructions} maxLength={2000} rows={4} onChange={(e) => put({ instructions: e.target.value })} placeholder="Our shoes run half a size small. Keep it friendly and casual." />
      </Row>
      <Row label="Model" htmlFor="set-as-model" hint="Any OpenRouter model that supports tools. The default is the cheapest we found that answers well: about $0.0002 a message. Claude Haiku (anthropic/claude-haiku-5.5) is a step up at about 4× the cost.">
        <Input id="set-as-model" value={a.model} onChange={(e) => put({ model: e.target.value })} placeholder="deepseek/deepseek-v4.1-flash-1214" className="font-mono text-sm" />
      </Row>
      <Row label="Daily limit" htmlFor="set-as-limit" hint="Most messages it answers each day. After that it points shoppers to your contact details.">
        <Input id="set-as-limit" type="number" min={1} max={10000} value={a.dailyLimit} onChange={(e) => put({ dailyLimit: Number(e.target.value) })} className="w-32" />
      </Row>
    </Section>
  );
}

function AppSection() {
  const [appearance, setLocal] = useState<Appearance>(getAppearance);
  const choose = (a: Appearance) => {
    setLocal(a);
    setAppearance(a);
  };
  return (
    <Section title="App" description="How Open Sell looks on this device. These apply straight away and don't affect your store.">
      <Row label="Appearance" hint="System follows your computer's light or dark setting.">
        <ToggleGroup type="single" variant="outline" value={appearance} onValueChange={(v) => v && choose(v as Appearance)}>
          <ToggleGroupItem value="light" className="px-3">
            <SunIcon /> Light
          </ToggleGroupItem>
          <ToggleGroupItem value="dark" className="px-3">
            <MoonIcon /> Dark
          </ToggleGroupItem>
          <ToggleGroupItem value="system" className="px-3">
            <MonitorIcon /> System
          </ToggleGroupItem>
        </ToggleGroup>
      </Row>
    </Section>
  );
}
