import type { Block, BlockFieldInfo, BlockTypeInfo, ContentProvider, Page, PageSummary, SiteSettings, SiteSettingsUpdate } from "./types.ts";

export interface EmDashAuth {
  /** Personal access token (ec_pat_…) for a site Open Sell connects to. */
  token?: string;
  /** Sign in through the dev server's passkey bypass. Only for the local site Open Sell runs itself. */
  devBypass?: boolean;
}

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

interface RawEntry {
  id: string;
  slug: string;
  status: string;
  data: { title?: string; content?: Block[] };
}

interface RawMedia {
  id: string;
  storageKey?: string;
  url?: string;
  width?: number | null;
  height?: number | null;
  filename?: string | null;
  mimeType?: string | null;
}

export interface UploadedImage {
  id: string;
  /** Absolute URL, usable outside the site (e.g. as a Stripe product image). */
  url: string;
  /** Value for an image field in a page block. */
  image: { id: string; src: string; alt: string; width?: number; height?: number; filename: string; mimeType: string };
}

interface RawField {
  slug: string;
  type: string;
  required?: boolean;
  options?: string[];
  validation?: { minItems?: number; maxItems?: number; options?: string[]; subFields?: RawField[] };
}

const PAGES = "pages";

/** EmDash over its REST API (/_emdash/api). */
export class EmDashContent implements ContentProvider {
  readonly name = "emdash";
  readonly siteUrl: string;
  readonly adminUrl: string;
  private auth: EmDashAuth;
  private session: string | null = null;

  constructor(siteUrl: string, auth: EmDashAuth = {}) {
    this.siteUrl = siteUrl.replace(/\/+$/, "");
    this.adminUrl = `${this.siteUrl}/_emdash/admin`;
    this.auth = auth;
  }

  async isReachable(): Promise<boolean> {
    try {
      const res = await fetch(this.siteUrl, { method: "HEAD", signal: AbortSignal.timeout(2000) });
      return res.ok || res.status < 500;
    } catch {
      return false;
    }
  }

  async getSettings(): Promise<SiteSettings> {
    const s = await this.api<{ title?: string; tagline?: string; logo?: { mediaId: string; alt?: string; url?: string } | null }>("GET", "/settings");
    return {
      title: s.title ?? null,
      tagline: s.tagline ?? null,
      logo: s.logo?.mediaId
        ? { mediaId: s.logo.mediaId, alt: s.logo.alt ?? "", url: s.logo.url ? new URL(s.logo.url, this.siteUrl).toString() : null }
        : null,
    };
  }

  async updateSettings(input: SiteSettingsUpdate): Promise<SiteSettings> {
    const body: Record<string, unknown> = {};
    if (input.title != null) body.title = input.title;
    if (input.tagline != null) body.tagline = input.tagline;
    if (input.logo !== undefined) body.logo = input.logo ? { mediaId: input.logo.mediaId, alt: input.logo.alt ?? "" } : null;
    await this.api("POST", "/settings", body);
    return this.getSettings();
  }

  async listPages(): Promise<PageSummary[]> {
    const { items } = await this.api<{ items: RawEntry[] }>("GET", `/content/${PAGES}?limit=100`);
    return items.map((e) => ({
      id: e.id,
      slug: e.slug,
      title: e.data.title ?? e.slug,
      status: e.status,
      blocks: (e.data.content ?? []).map((b) => ({
        key: b._key,
        type: b._type,
        headline: typeof b.headline === "string" ? b.headline : null,
      })),
    }));
  }

  async getPage(slug: string): Promise<Page> {
    const { item } = await this.read(await this.pageId(slug));
    return toPage(item);
  }

  async savePage(slug: string, input: { title?: string; blocks?: Block[] }): Promise<Page> {
    const id = await this.pageId(slug);
    const current = await this.read(id);
    const data: Record<string, unknown> = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.blocks !== undefined) data.content = input.blocks;
    await this.api("PUT", `/content/${PAGES}/${id}`, { data, _rev: current._rev });
    await this.api("POST", `/content/${PAGES}/${id}/publish`, {}); // pages keep drafts; publish so the site updates
    return toPage((await this.read(id)).item);
  }

  async createPage(input: { slug: string; title: string; blocks: Block[] }): Promise<Page> {
    const created = await this.api<{ item: RawEntry }>("POST", `/content/${PAGES}`, {
      slug: input.slug,
      data: { title: input.title, content: input.blocks },
    });
    await this.api("POST", `/content/${PAGES}/${created.item.id}/publish`, {});
    return toPage((await this.read(created.item.id)).item);
  }

  async listBlockTypes(): Promise<BlockTypeInfo[]> {
    const { items } = await this.api<{
      items: { slug: string; label: string; description?: string; currentVersion: number; versions: { version: number; fields: RawField[] }[] }[];
    }>("GET", "/schema/block-types");
    return items.map((t) => ({
      type: t.slug,
      label: t.label,
      description: t.description ?? null,
      version: t.currentVersion,
      fields: (t.versions.find((v) => v.version === t.currentVersion)?.fields ?? []).map(toFieldInfo),
    }));
  }

  /**
   * Uploads an image to the site's media library and returns it as an image-field value
   * (for page blocks) plus an absolute URL (for places outside the site, like Stripe).
   */
  async uploadImage(input: { data: Uint8Array; filename: string; mimeType: string; alt?: string }): Promise<UploadedImage> {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(input.data)], { type: input.mimeType }), input.filename);
    if (input.alt) form.set("alt", input.alt);
    const item = await this.api<{ item?: RawMedia } & RawMedia>("POST", "/media", form);
    const m = item.item ?? item;
    const src = m.url ?? `/_emdash/api/media/file/${m.storageKey}`;
    return {
      id: m.id,
      url: new URL(src, this.siteUrl).toString(),
      image: {
        id: m.id,
        src,
        alt: input.alt ?? "",
        width: m.width ?? undefined,
        height: m.height ?? undefined,
        filename: m.filename ?? input.filename,
        mimeType: m.mimeType ?? input.mimeType,
      },
    };
  }

  /** The newest saved revision of a page (EmDash keeps one per save), or null if none. */
  async latestRevisionId(pageId: string): Promise<string | null> {
    const res = await this.api<{ items?: { id: string }[] } | { id: string }[]>("GET", `/content/${PAGES}/${pageId}/revisions?limit=1`);
    const items = Array.isArray(res) ? res : (res.items ?? []);
    return items[0]?.id ?? null;
  }

  /** A page as it was at a revision. */
  async getRevision(revisionId: string): Promise<{ title: string; blocks: Block[] }> {
    const res = await this.api<{ item?: { data: { title?: string; content?: Block[] } }; data?: { title?: string; content?: Block[] } }>(
      "GET",
      `/revisions/${revisionId}`,
    );
    const data = res.item?.data ?? res.data ?? {};
    return { title: data.title ?? "", blocks: data.content ?? [] };
  }

  /** Brings a trashed page back. */
  async restorePageFromTrash(pageId: string): Promise<void> {
    await this.api("POST", `/content/${PAGES}/${pageId}/restore`, {});
    await this.api("POST", `/content/${PAGES}/${pageId}/publish`, {});
  }

  /** Every menu with its items (custom links), e.g. for snapshots. */
  async getMenus(): Promise<{ name: string; label: string; items: { label: string; url: string; cssClasses?: string }[] }[]> {
    const list = await this.api<{ items?: { name: string }[] } | { name: string }[]>("GET", "/menus");
    const names = (Array.isArray(list) ? list : (list.items ?? [])).map((m) => m.name);
    return Promise.all(
      names.map(async (name) => {
        const m = await this.api<{ label: string; items: { label: string; customUrl: string | null; cssClasses: string | null }[] }>("GET", `/menus/${name}`);
        return {
          name,
          label: m.label,
          items: m.items.map((i) => ({ label: i.label, url: i.customUrl ?? "#", ...(i.cssClasses ? { cssClasses: i.cssClasses } : {}) })),
        };
      }),
    );
  }

  /** Replaces a menu's items (and optionally its label, which footer menus show as a heading). */
  async setMenu(name: string, input: { label?: string; items: { label: string; url: string; cssClasses?: string }[] }): Promise<void> {
    const menu = await this.api<{ items: { id: string }[] }>("GET", `/menus/${name}`);
    if (input.label) await this.api("PUT", `/menus/${name}`, { label: input.label });
    for (const item of menu.items) await this.api("DELETE", `/menus/${name}/items/${item.id}`);
    for (const [i, item] of input.items.entries()) {
      await this.api("POST", `/menus/${name}/items`, {
        type: "custom",
        label: item.label,
        customUrl: item.url,
        cssClasses: item.cssClasses,
        sortOrder: i,
      });
    }
  }

  /** Moves a page to the trash (restorable from the admin). */
  async deletePage(slug: string): Promise<void> {
    await this.api("DELETE", `/content/${PAGES}/${await this.pageId(slug)}`);
  }

  /** Creates a block type unless one with this slug exists. Returns true if it was created. */
  async ensureBlockType(def: { slug: string; label: string; description?: string; icon?: string; category?: string; fields: unknown[] }): Promise<boolean> {
    const { items } = await this.api<{ items: { slug: string }[] }>("GET", "/schema/block-types");
    if (items.some((t) => t.slug === def.slug)) return false;
    await this.api("POST", "/schema/block-types", def);
    return true;
  }

  /** Adds a block type to a blocks field's allow-list, keeping the rest of its validation. */
  async allowBlockType(collection: string, field: string, type: string): Promise<void> {
    type Field = { validation?: { allowedTypes?: string[] } & Record<string, unknown> };
    const res = await this.api<Field & { item?: Field }>("GET", `/schema/collections/${collection}/fields/${field}`);
    const validation = (res.item ?? res).validation ?? {};
    const allowed = validation.allowedTypes;
    if (!allowed || allowed.includes(type)) return; // no allow-list means every type is allowed
    await this.api("PUT", `/schema/collections/${collection}/fields/${field}`, {
      validation: { ...validation, allowedTypes: [...allowed, type] },
    });
  }

  private async pageId(slug: string): Promise<string> {
    const page = (await this.listPages()).find((p) => p.slug === slug || p.id === slug);
    if (!page) throw new Error(`No page with slug "${slug}"`);
    return page.id;
  }

  private read(id: string) {
    return this.api<{ item: RawEntry; _rev?: string }>("GET", `/content/${PAGES}/${id}`);
  }

  private async api<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    const multipart = body instanceof FormData; // fetch sets the multipart boundary itself
    if (body !== undefined && !multipart) headers["content-type"] = "application/json";
    if (this.auth.token) headers.authorization = `Bearer ${this.auth.token}`;
    else if (this.auth.devBypass) {
      this.session ??= await this.devSession();
      headers.cookie = this.session;
      if (method !== "GET") headers["x-emdash-request"] = "1"; // required for cookie-authenticated writes
    }

    const res = await fetch(`${this.siteUrl}/_emdash/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : multipart ? body : JSON.stringify(body),
    });
    if (res.status === 401 && this.auth.devBypass && !retried) {
      this.session = null; // session expired (e.g. the site restarted): sign in again
      return this.api(method, path, body, true);
    }
    const envelope = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
    if (!res.ok || !envelope?.success) {
      if (res.status === 401 || res.status === 403) {
        throw new Error("Open Sell isn't allowed to edit this site. Set EMDASH_TOKEN to an EmDash API token with content and settings access.");
      }
      throw new Error(envelope?.error?.message ?? `EmDash request failed (${res.status})`);
    }
    return envelope.data as T;
  }

  private async devSession(): Promise<string> {
    const res = await fetch(`${this.siteUrl}/_emdash/api/setup/dev-bypass`, { redirect: "manual" });
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith("astro-session="));
    if (!cookie) throw new Error("Couldn't sign in to the local site (dev bypass unavailable)");
    return cookie.split(";")[0]!;
  }
}

function toPage(e: RawEntry): Page {
  return { id: e.id, slug: e.slug, title: e.data.title ?? e.slug, blocks: e.data.content ?? [] };
}

function toFieldInfo(f: RawField): BlockFieldInfo {
  const v = f.validation;
  return {
    slug: f.slug,
    type: f.type,
    ...(f.required ? { required: true } : {}),
    ...(f.options || v?.options ? { options: f.options ?? v?.options } : {}),
    ...(v?.minItems !== undefined || v?.maxItems !== undefined ? { limits: `${v?.minItems ?? 0}-${v?.maxItems ?? "∞"} items` } : {}),
    ...(v?.subFields ? { subFields: v.subFields.map(toFieldInfo) } : {}),
  };
}
