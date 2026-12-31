import { createHash } from "node:crypto";
import { ISLAND_SLOTS } from "@opensell/site";
import { z } from "zod";
import { CONTEXTS, CONTEXT_NAMES, SCOPES, SCOPE_IDS, type Scope } from "./scopes.ts";

/**
 * The app manifest (docs/apps.md → Manifest): what an app is, the MCP server it runs, and every
 * tool, island, screen and scope it wants. The merchant approves an exact manifest; its hash is
 * pinned in the grant, and anything that widens it needs approval again.
 */

/** Tools every app implements for the install handshake. They're never offered to the assistant. */
export const RESERVED_TOOLS = ["opensell_install", "opensell_uninstall"] as const;

const https = z.string().max(2000).regex(/^https:\/\/[^\s]+$/, "an https:// URL");
const toolName = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, "letters, digits, _ and -");
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);

export const ManifestSchema = z
  .object({
    $schema: z.string().optional(),
    manifestVersion: z.literal(1),
    id: z.string().max(100).regex(/^[a-z0-9]+(\.[a-z0-9-]+)+$/, "a reverse-DNS id like com.example.reviews"),
    name: z.string().min(1).max(60),
    version: z.string().regex(/^\d+\.\d+\.\d+([-+][\w.-]+)?$/, "a semver version like 1.4.0"),
    description: z.string().max(300),
    publisher: z.object({
      name: z.string().min(1).max(100),
      url: https,
      support: z.string().max(300).regex(/^(https:\/\/|mailto:)[^\s]+$/),
      privacyPolicy: https,
      keys: z.string().max(2000).regex(/^https?:\/\/[^\s]+$/).optional(), // http:// only for local development, as with mcp.url
    }),
    icon: https.optional(),
    mcp: z.object({
      // http:// is accepted here only so local development servers validate; the network layer refuses it otherwise.
      url: z.string().max(2000).regex(/^https?:\/\/[^\s]+$/),
      transport: z.literal("streamable-http"),
      auth: z.enum(["install-assertion", "oauth"]).default("install-assertion"),
      tools: z
        .array(
          z.object({
            name: toolName,
            description: z.string().min(1).max(1000),
            inputSchemaHash: z.string().regex(/^sha256-[0-9a-f]{64}$/),
            scopes: z.array(z.enum(SCOPE_IDS)).max(12).default([]),
            destructive: z.boolean().default(false),
            context: z.array(z.enum(CONTEXT_NAMES)).max(8).default([]),
          }),
        )
        .max(50)
        .default([]),
    }),
    islands: z
      .array(
        z.object({
          id: slug,
          label: z.string().min(1).max(60),
          slots: z.array(z.enum(ISLAND_SLOTS)).min(1),
          render: toolName,
          format: z.enum(["blocks", "html"]).default("blocks"),
          scopes: z.array(z.enum(SCOPE_IDS)).max(12).default([]),
          refresh: z.enum(["publish", "hourly", "daily"]).default("publish"),
        }),
      )
      .max(10)
      .default([]),
    screens: z
      .array(z.object({ id: slug, label: z.string().min(1).max(40), tool: toolName, placement: z.enum(["menu", "app-page"]).default("app-page") }))
      .max(10)
      .default([]),
    launchUrl: https.optional(),
    scopes: z.partialRecord(z.enum(SCOPE_IDS), z.string().min(1).max(200)).default({}),
    /** Detached JWS (header..signature) over the canonical JSON of the manifest without this field. */
    signature: z.string().max(4000).optional(),
  })
  .superRefine((m, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const asked = new Set(Object.keys(m.scopes) as Scope[]);
    for (const s of asked) if (!SCOPES[s].supported) issue(`Scope ${s} isn't supported yet`);
    const tools = new Map(m.mcp.tools.map((t) => [t.name, t]));
    if (tools.size !== m.mcp.tools.length) issue("Tool names must be unique");
    for (const t of m.mcp.tools) {
      if ((RESERVED_TOOLS as readonly string[]).includes(t.name)) issue(`${t.name} is reserved for the install handshake`);
      for (const s of t.scopes) if (!asked.has(s)) issue(`Tool ${t.name} needs ${s}, which isn't in scopes`);
      for (const c of t.context) {
        const need = CONTEXTS[c].scope;
        if (need && !t.scopes.includes(need)) issue(`Tool ${t.name} attaches ${c}, which needs ${need} in its scopes`);
      }
    }
    for (const i of m.islands) {
      if (!tools.has(i.render)) issue(`Island ${i.id} renders with ${i.render}, which isn't a declared tool`);
      for (const s of i.scopes) if (!asked.has(s)) issue(`Island ${i.id} needs ${s}, which isn't in scopes`);
    }
    if (m.islands.length && !asked.has("storefront:islands")) issue("Apps with islands must ask for storefront:islands");
    for (const s of m.screens) if (!tools.has(s.tool)) issue(`Screen ${s.id} opens with ${s.tool}, which isn't a declared tool`);
    if (!m.mcp.tools.length && !m.islands.length && !m.screens.length && !m.launchUrl) issue("An app needs at least one tool, island, screen or launch URL");
    if (m.mcp.auth === "oauth") issue("Apps that link an account (oauth) aren't supported yet");
  });
export type Manifest = z.infer<typeof ManifestSchema>;

/** JSON with keys sorted at every level, so the same content always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

export const sha256 = (text: string) => `sha256-${createHash("sha256").update(text).digest("hex")}`;

/** The hash the grant pins (the manifest without its signature). */
export function manifestHash(m: Manifest): string {
  const { signature: _, ...rest } = m;
  return sha256(canonicalJson(rest));
}

/** The hash of a tool's input schema as its MCP server serves it (`inputSchemaHash`). */
export const schemaHash = (inputSchema: unknown) => sha256(canonicalJson(inputSchema ?? {}));

/** The scopes an approval grants: everything the manifest asks for. */
export const grantedScopes = (m: Manifest) => Object.keys(m.scopes).sort() as Scope[];

/**
 * What changed between the approved manifest and a newer one (docs/apps.md → Re-approval rules).
 * `widened` changes pause the app until the merchant approves; the rest apply automatically.
 */
export function compareManifests(old: Manifest, next: Manifest): { widened: string[]; other: string[] } {
  const widened: string[] = [];
  const other: string[] = [];
  const oldScopes = new Set(Object.keys(old.scopes));
  for (const s of Object.keys(next.scopes)) if (!oldScopes.has(s)) widened.push(`asks for a new permission: ${SCOPES[s as Scope].label}`);
  for (const s of oldScopes) if (!(s in next.scopes)) other.push(`no longer asks for ${s}`);

  const oldTools = new Map(old.mcp.tools.map((t) => [t.name, t]));
  for (const t of next.mcp.tools) {
    const before = oldTools.get(t.name);
    if (!before) widened.push(`adds a tool: ${t.name}`);
    else if (canonicalJson(before) !== canonicalJson(t)) widened.push(`changes the tool ${t.name}`);
  }
  for (const name of oldTools.keys()) if (!next.mcp.tools.some((t) => t.name === name)) other.push(`removes the tool ${name}`);

  const oldIslands = new Map(old.islands.map((i) => [i.id, i]));
  for (const i of next.islands) {
    const before = oldIslands.get(i.id);
    if (!before) widened.push(`adds website content: ${i.label}`);
    else if (i.slots.some((s) => !before.slots.includes(s)) || i.render !== before.render || i.scopes.some((s) => !before.scopes.includes(s)))
      widened.push(`changes where or how ${i.label} appears`);
    else if (canonicalJson(before) !== canonicalJson(i)) other.push(`updates ${i.label}`);
  }
  for (const id of oldIslands.keys()) if (!next.islands.some((i) => i.id === id)) other.push(`removes the island ${id}`);

  const oldScreens = new Set(old.screens.map((s) => `${s.id}:${s.tool}`));
  for (const s of next.screens) if (!oldScreens.has(`${s.id}:${s.tool}`)) widened.push(`adds a screen: ${s.label}`);
  if (new URL(old.mcp.url).host !== new URL(next.mcp.url).host) widened.push(`moves to a different server (${new URL(next.mcp.url).host})`);
  if (old.publisher.keys !== next.publisher.keys) widened.push("changes its signing keys");
  if (old.launchUrl !== next.launchUrl && next.launchUrl) widened.push("changes its launch link");
  if (old.version !== next.version) other.push(`version ${old.version} → ${next.version}`);
  return { widened, other };
}
