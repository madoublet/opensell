import { SCOPES, type Install } from "@opensell/mcp-apps";

/** An installed app as the UI sees it: never its keys. */
export function appSummary(i: Install) {
  const m = i.manifest;
  return {
    id: i.appId,
    name: m.name,
    version: m.version,
    description: m.description,
    icon: m.icon ?? null,
    publisher: m.publisher,
    verified: i.publisherKey !== null,
    status: i.status,
    statusReason: i.statusReason,
    manifestUrl: i.manifestUrl,
    dataHost: new URL(m.mcp.url).host,
    installedAt: i.installedAt,
    checkedAt: i.checkedAt,
    scopes: i.scopes.map((id) => ({ id, label: SCOPES[id].label, reason: m.scopes[id] ?? "", sensitive: SCOPES[id].sensitive })),
    tools: m.mcp.tools.map((t) => ({ name: t.name, description: t.description, destructive: t.destructive })),
    islands: m.islands.map((x) => ({ id: x.id, label: x.label, slots: x.slots, refresh: x.refresh })),
    screens: m.screens.map((s) => ({ id: s.id, label: s.label, placement: s.placement })),
    launch: Boolean(m.launchUrl),
    pending: i.pending ? { version: i.pending.manifest.version, manifestHash: i.pending.manifestHash, widened: i.pending.widened } : null,
  };
}
export type AppSummary = ReturnType<typeof appSummary>;

/** Refusals are the caller's problem (400); anything else is the app's (502). */
export const statusFor = (e: unknown) => (e instanceof Error && "kind" in e && (e as { kind: string }).kind === "refused" ? 400 : 502);
