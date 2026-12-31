import type { AppRecord, FormsRepo, RemoteSiteConfig } from "@opensell/data";

/**
 * Keeps the managed site and Open Sell in step without the site ever calling Open Sell (it may
 * be on Cloudflare while Open Sell runs on a laptop):
 * - publishes website forms into the site's settings ("forms") whenever they change, and
 *   periodically, since editing an app's fields changes its forms too;
 * - collects form submissions the site has queued and saves each into its form's app, then
 *   (for forms with addToCustomers) adds the person to the store's customers.
 */
export class SiteSync {
  private config: RemoteSiteConfig;
  private forms: () => FormsRepo;
  private toCustomers: ((slug: string, record: AppRecord, marketingOptIn: boolean) => Promise<void>) | null;
  private published: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private onSaved: (() => void) | null;
  log: string[] = [];

  constructor(opts: {
    config: RemoteSiteConfig;
    forms: () => FormsRepo;
    /** Adds a submission's person to the customers; null when no commerce provider is configured. */
    toCustomers?: ((slug: string, record: AppRecord, marketingOptIn: boolean) => Promise<void>) | null;
    /** After submissions are saved: apps may publish them back to the site (e.g. reviews that need no approval). */
    onSaved?: () => void;
  }) {
    this.onSaved = opts.onSaved ?? null;
    this.config = opts.config;
    this.forms = opts.forms;
    this.toCustomers = opts.toCustomers ?? null;
  }

  start(intervalMs = 15_000) {
    // One collector per process: a reloaded server (dev) replaces the previous instance's timer.
    const g = globalThis as { __opensellSiteSync?: ReturnType<typeof setInterval> };
    if (g.__opensellSiteSync) clearInterval(g.__opensellSiteSync);
    this.timer = g.__opensellSiteSync = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
  }

  /** Publishes forms (only if they changed since the last publish). */
  async publishForms(force = false) {
    const forms = JSON.stringify(await this.forms().publicForms());
    if (!force && forms === this.published) return;
    await this.config.set({ forms });
    this.published = forms;
  }

  /** Saves queued submissions into their apps. Returns how many were saved. */
  async collect(): Promise<number> {
    let saved = 0;
    for (;;) {
      const batch = await this.config.submissions(50);
      if (batch.length === 0) return saved;
      for (const s of batch) {
        try {
          const { def, record, marketingOptIn } = await this.forms().submit(s.form_id, JSON.parse(s.data) as Record<string, unknown>);
          saved++;
          if (def.addToCustomers && this.toCustomers) {
            // The record is saved either way; a Stripe hiccup only means adding them to customers later.
            await this.toCustomers(def.app, record, marketingOptIn).catch((err) =>
              this.note(`Saved a "${s.form_id}" submission but couldn't add them to customers: ${err instanceof Error ? err.message : String(err)}`),
            );
          }
        } catch (err) {
          // Dropped rather than retried forever; the site already checked required fields.
          this.note(`A submission to the "${s.form_id}" form couldn't be saved: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      await this.config.ack(batch.map((s) => s.id));
      if (saved) this.onSaved?.();
      if (batch.length < 50) return saved;
    }
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.publishForms();
      await this.collect();
    } catch {
      // The site may be starting or offline; try again next tick.
    } finally {
      this.busy = false;
    }
  }

  private note(line: string) {
    this.log.push(`${new Date().toISOString()} ${line}`);
    this.log.splice(0, Math.max(0, this.log.length - 50));
  }
}
