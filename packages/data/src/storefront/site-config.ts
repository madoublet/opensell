/**
 * The managed site's Open Sell settings (theme, brand and custom CSS, cart, forms) live in the
 * site's own database, so they work the same locally and on Cloudflare and change live without
 * a rebuild. The storefront kit's /api/opensell/admin route reads and writes them; Open Sell
 * authenticates with the shared secret the site has as OPENSELL_SECRET.
 */
export interface SiteConfig {
  /** Values for the given keys; missing keys are null. */
  get(keys: string[]): Promise<Record<string, string | null>>;
  /** Sets values; null removes a key. */
  set(entries: Record<string, string | null>): Promise<void>;
}

/** A form submission the site has queued for Open Sell. */
export interface QueuedSubmission {
  id: string;
  form_id: string;
  data: string; // JSON
  created_at: string;
}

/** One shopping assistant exchange, as the live site logged it. Cost is in millionths of a dollar. */
export interface AssistantLogEntry {
  id: string;
  at: string;
  question: string;
  answer: string;
  tools: string; // comma-separated tool names
  cost_micro: number;
}

export class RemoteSiteConfig implements SiteConfig {
  private siteUrl: () => string | null;
  private secret: () => string | null;

  /** `siteUrl` is read on every call, so it can follow the site to a new address once it's published. */
  constructor(opts: { siteUrl: string | (() => string | null); secret: () => string | null }) {
    const url = opts.siteUrl;
    this.siteUrl = typeof url === "function" ? () => url()?.replace(/\/+$/, "") ?? null : () => url.replace(/\/+$/, "");
    this.secret = opts.secret;
  }

  async get(keys: string[]): Promise<Record<string, string | null>> {
    const { values } = await this.call<{ values: Record<string, string> }>({ op: "get", keys });
    return Object.fromEntries(keys.map((k) => [k, values[k] ?? null]));
  }

  async set(entries: Record<string, string | null>): Promise<void> {
    if (Object.keys(entries).length) await this.call({ op: "set", entries });
  }

  /** Throws with the site's reason when Open Sell can't manage it (old kit, missing secret). */
  async ping(): Promise<void> {
    await this.call({ op: "ping" });
  }

  /** The site's analytics counters and daily visitors since a day (YYYY-MM-DD). */
  async stats(since: string): Promise<{ rows: { day: string; kind: string; key: string; count: number }[]; visitors: { day: string; count: number }[] }> {
    return this.call({ op: "stats", since });
  }

  /** The shopping assistant's recent conversations (questions with emails and order numbers blanked out), newest first. */
  async assistantLog(limit = 50): Promise<AssistantLogEntry[]> {
    return (await this.call<{ entries: AssistantLogEntry[] }>({ op: "assistant", limit })).entries;
  }

  async submissions(limit = 50): Promise<QueuedSubmission[]> {
    return (await this.call<{ submissions: QueuedSubmission[] }>({ op: "submissions", limit })).submissions;
  }

  async ack(ids: string[]): Promise<void> {
    if (ids.length) await this.call({ op: "ack", ids });
  }

  private async call<T>(body: unknown): Promise<T> {
    const secret = this.secret();
    if (!secret) throw new Error("Open Sell doesn't have this site's secret yet");
    const siteUrl = this.siteUrl();
    if (!siteUrl) throw new Error("The website isn't published yet");
    const res = await fetch(`${siteUrl}/api/opensell/admin`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-opensell-secret": secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      const reason = res.status === 404 ? "the site doesn't have Open Sell's settings route yet" : (data.error ?? `status ${res.status}`);
      throw new Error(`Couldn't reach the site's Open Sell settings: ${reason}`);
    }
    return data;
  }
}

/** In-memory settings, for tests. */
export class MemorySiteConfig implements SiteConfig {
  values = new Map<string, string>();

  async get(keys: string[]) {
    return Object.fromEntries(keys.map((k) => [k, this.values.get(k) ?? null]));
  }

  async set(entries: Record<string, string | null>) {
    for (const [k, v] of Object.entries(entries)) {
      if (v === null) this.values.delete(k);
      else this.values.set(k, v);
    }
  }
}
