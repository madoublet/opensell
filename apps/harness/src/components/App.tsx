import { useCallback, useEffect, useState } from "react";
import type { AppDef } from "@opensell/data";
import { api } from "../lib/client.ts";
import { AppView } from "./kit/AppView.tsx";
import { AgentPane } from "./panes/AgentPane.tsx";
import { HomeView } from "./panes/HomeView.tsx";
import { OrdersView } from "./panes/OrdersView.tsx";
import { Menu, type Section } from "./panes/Menu.tsx";
import { ProductsView } from "./panes/ProductsView.tsx";
import { AppsView } from "./panes/AppsView.tsx";
import { ThemesView } from "./panes/ThemesView.tsx";
import { SettingsView } from "./panes/SettingsView.tsx";
import { HistoryView } from "./panes/HistoryView.tsx";
import { CustomersView } from "./panes/CustomersView.tsx";
import { WebsiteView } from "./panes/WebsiteView.tsx";
import { readAgentWidth, ResizeHandle } from "./ResizeHandle.tsx";

function sectionFromHash(): Section {
  const hash = location.hash.slice(1);
  const renamed: Record<string, Section> = { payments: "products", inbox: "orders" };
  return ((renamed[hash] ?? hash) as Section) || "home";
}

export function App({ storeName: envStoreName }: { storeName: string }) {
  // The open section lives in the URL hash so reloads and links keep their place.
  const [section, setSectionState] = useState<Section>(sectionFromHash);
  const setSection = useCallback((s: Section) => {
    setSectionState(s);
    history.replaceState(null, "", `#${s}`);
  }, []);
  useEffect(() => {
    const onHash = () => setSectionState(sectionFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  // Bumped whenever the agent changes something, so the open view refetches.
  const [version, setVersion] = useState(0);
  const [unread, setUnread] = useState(0);
  const [apps, setApps] = useState<AppDef[]>([]);
  const [agentWidth, setAgentWidth] = useState(readAgentWidth);
  const [siteUrl, setSiteUrl] = useState<string | null>(null);
  // The store's name comes from the site's title (Settings > Store); STORE_NAME is the fallback.
  const [siteTitle, setSiteTitle] = useState<string | null>(null);
  const storeName = siteTitle || envStoreName;

  useEffect(() => {
    api<{ siteUrl: string }>("/api/site").then((s) => setSiteUrl(s.siteUrl)).catch(() => {});
  }, []);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  // Refreshes only the menu badges (e.g. after Orders marks orders as seen), without reloading the open view.
  const [badgeTick, setBadgeTick] = useState(0);
  const refreshBadges = useCallback(() => setBadgeTick((t) => t + 1), []);

  useEffect(() => {
    api<{ unread: number }>("/api/overview").then((o) => setUnread(o.unread)).catch(() => {});
    api<{ apps: AppDef[] }>("/api/apps").then((r) => setApps(r.apps)).catch(() => {});
    api<{ store: { title: string | null } }>("/api/settings").then((s) => setSiteTitle(s.store.title)).catch(() => {});
  }, [version, badgeTick]);

  let view: React.ReactNode;
  if (section.startsWith("app:")) view = <AppView key={section} slug={section.slice(4)} version={version} onChange={refresh} />;
  else if (section === "orders") view = <OrdersView version={version} onSeen={refreshBadges} />;
  else if (section === "website") view = <WebsiteView version={version} />;
  else if (section === "products") view = <ProductsView version={version} onChange={refresh} />;
  else if (section === "themes") view = <ThemesView storeName={storeName} onApplied={refresh} />;
  else if (section === "apps") view = <AppsView />;
  else if (section === "settings") view = <SettingsView onSaved={refresh} />;
  else if (section === "customers") view = <CustomersView version={version} />;
  else if (section === "history") view = <HistoryView version={version} onChange={refresh} />;
  else view = <HomeView storeName={storeName} version={version} onNavigate={setSection} />;

  return (
    <div className="frame" style={{ "--agent-w": `${agentWidth}px` } as React.CSSProperties}>
      <AgentPane storeName={storeName} onActions={refresh} />
      <ResizeHandle width={agentWidth} onResize={setAgentWidth} />
      <div className="workspace">
        <Menu storeName={storeName} apps={apps} section={section} unread={unread} siteUrl={siteUrl} onSelect={setSection} />
        <main className="view">{view}</main>
      </div>
    </div>
  );
}
