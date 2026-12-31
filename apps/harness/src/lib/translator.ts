import type { UsageRepo } from "@opensell/data";
import { LANGUAGES, siteLanguages, translatableTexts, translationFits, type LanguageCode, type SiteStore, type Translations } from "@opensell/site";
import type { Storefront } from "./storefront.ts";

/** Cheap and good at short shop copy; about $0.02 per million words in, so a whole store costs well under a cent per language. */
export const DEFAULT_TRANSLATION_MODEL = "deepseek/deepseek-v4.1-flash-1214";
const BATCH_CHARS = 6000;
const BATCH_ITEMS = 60;
const PARALLEL = 3;

export interface LanguageStatus {
  code: LanguageCode;
  name: string;
  main: boolean;
  /** Texts this language's copy shows that a translation could cover, and how many have one. */
  total: number;
  translated: number;
  manual: number;
}

/**
 * Keeps each extra language's translation table (`translations/<code>.json`) current. It finds the
 * texts the site shows that have no translation yet (content, product text, the storefront's own
 * wording), has an OpenRouter model translate only those, checks each answer can't break the page
 * (translationFits), and drops entries for texts the site no longer has. Hand-made translations
 * (`manual`) are never replaced. With site.languages.auto it runs before every publish and a few
 * seconds after changes; otherwise only when asked.
 */
export class Translator {
  private store: SiteStore;
  private storefront: Storefront;
  private env: Record<string, string | undefined>;
  private usage: UsageRepo | null;
  private running: Promise<number> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  lastError: string | null = null;
  lastRun: string | null = null;
  /** Called after a run that added translations (the preview and live site then rebuild). */
  onChange: (() => void) | null = null;

  constructor(opts: { storefront: Storefront; env: Record<string, string | undefined>; usage?: UsageRepo }) {
    this.storefront = opts.storefront;
    this.store = opts.storefront.store;
    this.env = opts.env;
    this.usage = opts.usage ?? null;
  }

  get model(): string {
    return this.env.TRANSLATION_MODEL?.trim() || DEFAULT_TRANSLATION_MODEL;
  }

  get busy(): boolean {
    return this.running !== null;
  }

  private async key(): Promise<string | null> {
    return (await this.storefront.assistantKey.current())?.key ?? null;
  }

  /** The languages whose tables need filling: the others, plus the main one when it isn't English (for the storefront's wording). */
  private async targets(): Promise<LanguageCode[]> {
    const site = await this.store.getSite();
    const [main, ...others] = siteLanguages(site);
    return main === "en" ? others : [main!, ...others];
  }

  async status(): Promise<{ languages: LanguageStatus[]; busy: boolean; lastError: string | null; lastRun: string | null; model: string; ready: boolean }> {
    const input = await this.storefront.input();
    const langs = siteLanguages(input.site);
    const languages = await Promise.all(
      langs.map(async (code, i) => {
        const table = input.translations?.[code] ?? { strings: {}, manual: [] };
        const texts = i === 0 && code === "en" ? [] : translatableTexts(input, code);
        return { code, name: LANGUAGES[code].name, main: i === 0, total: texts.length, translated: texts.filter((t) => t in table.strings).length, manual: table.manual.length };
      }),
    );
    return { languages, busy: this.busy, lastError: this.lastError, lastRun: this.lastRun, model: this.model, ready: Boolean(await this.key()) };
  }

  /** Translates soon (debounced), when automatic translation is on. */
  schedule(delayMs = 4000) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.store
        .getSite()
        .then((s) => (s.languages.auto && s.languages.others.length ? this.sync() : 0))
        .catch(() => {});
    }, delayMs);
  }

  /** Fills in every missing translation now. Returns how many it added. Overlapping calls share one run. */
  sync(): Promise<number> {
    if (this.running) return this.running;
    this.running = this.run().finally(() => {
      this.running = null;
      this.lastRun = new Date().toISOString();
    });
    return this.running;
  }

  /** Before publishing: translate first when automatic translation is on, but never block a publish on it. */
  async beforePublish(): Promise<void> {
    const site = await this.store.getSite();
    if (!site.languages.auto || !site.languages.others.length) return;
    await this.sync().catch(() => 0);
  }

  private async run(): Promise<number> {
    const targets = await this.targets();
    if (!targets.length) return 0;
    const key = await this.key();
    if (!key) {
      this.lastError = "Add an OpenRouter key in Settings → Keys to translate automatically.";
      return 0;
    }
    const input = await this.storefront.input();
    let added = 0;
    const errors: string[] = [];
    for (const lang of targets) {
      const texts = translatableTexts(input, lang);
      const wanted = new Set(texts);
      const table = await this.store.getTranslations(lang);
      const missing = texts.filter((t) => !(t in table.strings));
      const found = new Map<string, string>();
      const batches = chunk(missing);
      for (let i = 0; i < batches.length; i += PARALLEL) {
        const results = await Promise.allSettled(batches.slice(i, i + PARALLEL).map((b) => this.translate(b, lang, key)));
        for (const r of results) {
          if (r.status === "fulfilled") for (const [s, t] of r.value) found.set(s, t);
          else errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
        }
      }
      // Merge into the table as it is now (the merchant may have edited it meanwhile) and drop texts the site no longer shows.
      await this.store.exclusive(async () => {
        const now = await this.store.getTranslations(lang);
        const strings: Record<string, string> = {};
        for (const [s, t] of Object.entries(now.strings)) if (wanted.has(s) || now.manual.includes(s)) strings[s] = t;
        for (const [s, t] of found) if (!(s in strings)) strings[s] = t;
        const next: Translations = { strings, manual: now.manual.filter((s) => s in strings) };
        if (JSON.stringify(next) !== JSON.stringify(now)) await this.store.saveTranslations(lang, next);
      });
      added += found.size;
    }
    this.lastError = errors.length ? `Some text couldn't be translated (${errors[0]}). It shows in the main language for now.` : null;
    if (added) this.onChange?.();
    return added;
  }

  /** One model call: a batch of texts → their translations (only the ones that fit). */
  private async translate(texts: string[], lang: LanguageCode, key: string): Promise<Map<string, string>> {
    const site = await this.store.getSite();
    const ids = Object.fromEntries(texts.map((t, i) => [String(i + 1), t]));
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "Open Sell translator" },
      body: JSON.stringify({
        model: this.model,
        response_format: { type: "json_object" },
        usage: { include: true },
        messages: [
          { role: "system", content: translatorPrompt(LANGUAGES[lang].english, site.title) },
          { role: "user", content: JSON.stringify(ids) },
        ],
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } };
    await this.usage
      ?.record({ sessionId: "translator", agent: "translator", provider: "openrouter", model: this.model, inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0, costUsd: body.usage?.cost ?? null })
      .catch(() => {});
    const raw = (body.choices?.[0]?.message?.content ?? "").replace(/^```(?:json)?\s*|\s*```$/g, "");
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      throw new Error("the model's answer wasn't valid JSON");
    }
    const out = new Map<string, string>();
    for (const [id, source] of Object.entries(ids)) {
      const t = parsed[id];
      if (typeof t === "string" && translationFits(source, t)) out.set(source, t);
    }
    return out;
  }
}

/** Groups texts into batches small enough for one quick call. */
function chunk(texts: string[]): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let size = 0;
  for (const t of texts) {
    if (cur.length && (size + t.length > BATCH_CHARS || cur.length >= BATCH_ITEMS)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(t);
    size += t.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

function translatorPrompt(language: string, store: string): string {
  return [
    `You translate the website of an online store called "${store}" into ${language}.`,
    "You get a JSON object of numbered texts. Reply with a JSON object with the same numbers, each mapped to its translation. Translate every one; never add or drop numbers.",
    "Rules:",
    `- Write natural, concise ${language} that a native shopper would expect on a good online store: buttons short, headings punchy, the same tone as the original.`,
    "- Keep {placeholders} like {n}, {price} or {name} exactly as they are.",
    "- Keep Markdown (**bold**, [link](/path), lists) and HTML exactly: same tags, attributes, classes and links, in the same order. Translate only the words people read, including alt, title, aria-label and placeholder values.",
    `- Keep the store's name "${store}", brand names, product model names, sizes (S, M, L, 10.5) and codes unchanged.`,
    "- If a text is already in the target language, return it unchanged.",
  ].join("\n");
}
