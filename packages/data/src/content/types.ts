/**
 * Content provider contract. EmDash owns site content (pages, media); Open Sell
 * either deploys its own EmDash instance or connects to an existing one.
 *
 * Pages are made of typed blocks (hero, features, call to action…). Each block
 * keeps its `_type`, `_version` and `_key`; everything else is the block's fields.
 */
export interface Block {
  _type: string;
  _version: number;
  _key: string;
  [field: string]: unknown;
}

export interface PageSummary {
  id: string;
  slug: string;
  title: string;
  status: string;
  /** Short outline so the agent can find the right block without loading every page. */
  blocks: { key: string; type: string; headline: string | null }[];
}

export interface Page {
  id: string;
  slug: string;
  title: string;
  blocks: Block[];
}

export interface BlockFieldInfo {
  slug: string;
  type: string;
  required?: boolean;
  options?: string[];
  limits?: string; // e.g. "1-6 items"
  subFields?: BlockFieldInfo[];
}

export interface BlockTypeInfo {
  type: string;
  label: string;
  description: string | null;
  version: number;
  fields: BlockFieldInfo[];
}

export interface SiteSettings {
  title: string | null;
  tagline: string | null;
  /** Replaces the text name in the site header and footer. */
  logo?: { mediaId: string; url: string | null; alt: string } | null;
}

export interface SiteSettingsUpdate {
  title?: string | null;
  tagline?: string | null;
  logo?: { mediaId: string; alt?: string } | null; // null removes it
}

export interface ContentProvider {
  readonly name: string;
  readonly siteUrl: string;
  readonly adminUrl: string;
  /** True when the site responds. */
  isReachable(): Promise<boolean>;
  getSettings(): Promise<SiteSettings>;
  updateSettings(input: SiteSettingsUpdate): Promise<SiteSettings>;
  listPages(): Promise<PageSummary[]>;
  getPage(slug: string): Promise<Page>;
  /** Replaces the page's title and/or blocks and publishes the change. */
  savePage(slug: string, input: { title?: string; blocks?: Block[] }): Promise<Page>;
  createPage(input: { slug: string; title: string; blocks: Block[] }): Promise<Page>;
  listBlockTypes(): Promise<BlockTypeInfo[]>;
}
