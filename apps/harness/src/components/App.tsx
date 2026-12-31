import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { AgentFocus } from "../lib/agent-focus.ts";
import { AgentFocusContext } from "./AgentFocus.tsx";
import { CommerceContext, DEFAULT_COMMERCE, type CommerceInfo } from "./CommerceContext.tsx";
import type { AppDef } from "@opensell/data";
import { api } from "../lib/client.ts";
import { AppView } from "./kit/AppView.tsx";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SparklesIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { watchSystemAppearance } from "../lib/appearance.ts";
import { AgentPane } from "./panes/AgentPane.tsx";
import { HomeView } from "./panes/HomeView.tsx";
import { OrdersView } from "./panes/OrdersView.tsx";
import { Menu, type Section } from "./panes/Menu.tsx";
import { ProductsView } from "./panes/ProductsView.tsx";
import { AppsView } from "./panes/AppsView.tsx";
import { McpAppView } from "./panes/McpAppView.tsx";
import { ThemesView } from "./panes/ThemesView.tsx";
import { SettingsView } from "./panes/SettingsView.tsx";
import { HistoryView } from "./panes/HistoryView.tsx";
import { CustomersView } from "./panes/CustomersView.tsx";
import { WebsiteView } from "./panes/WebsiteView.tsx";
import { ShopAssistantView } from "./panes/ShopAssistantView.tsx";
import { SetupView } from "./panes/SetupView.tsx";
import { ReviewsView } from "./panes/ReviewsView.tsx";
import { DiscountsView } from "./panes/DiscountsView.tsx";
import { readAgentWidth, ResizeHandle } from "./ResizeHandle.tsx";

// The code editor (Monaco) is large, so it loads only when opened.
const CodeView = lazy(() => import("./panes/CodeView.tsx").then((m) => ({ default: m.CodeView })));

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
  // The assistant can be hidden; whether it's open is remembered per browser.
  const [agentOpen, setAgentOpen] = useState(readAgentOpen);
  // What the assistant is changing: its screen opens and its menu item glows until a moment after the turn ends.
  const [focus, setFocus] = useState<AgentFocus | null>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onFocus = useCallback(
    (f: AgentFocus | null) => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
      if (!f) {
        focusTimer.current = setTimeout(() => setFocus(null), 1200);
        return;
      }
      setFocus(f);
      setSection(f.section as Section);
    },
    [setSection],
  );
  const toggleAgent = (open: boolean) => {
    setAgentOpen(open);
    try {
      localStorage.setItem(AGENT_OPEN_KEY, open ? "1" : "0");
    } catch {}
  };
  const [siteUrl, setSiteUrl] = useState<string | null>(null);
  // The store's name comes from the site's title (Settings > Store); STORE_NAME is the fallback.
  const [siteTitle, setSiteTitle] = useState<string | null>(null);
  const [storeIcon, setStoreIcon] = useState<string | null>(null);
  const [assistantOn, setAssistantOn] = useState(false);
  const [commerce, setCommerce] = useState<CommerceInfo>(DEFAULT_COMMERCE);
  const [reviewsWaiting, setReviewsWaiting] = useState<number | null>(null);
  const [appScreens, setAppScreens] = useState<{ section: Section; label: string }[]>([]);
  const storeName = siteTitle || envStoreName;

  useEffect(() => watchSystemAppearance(), []);

  // First run: no AI key and no payment provider key yet, so start with the setup screen.
  useEffect(() => {
    api<{ ready: { ai: boolean; stripe: boolean } }>("/api/settings/env")
      .then((r) => {
        if (!r.ready.ai && !r.ready.stripe && !location.hash) setSection("setup");
      })
      .catch(() => {});
  }, [setSection]);

  useEffect(() => {
    api<{ liveUrl: string | null }>("/api/website").then((s) => setSiteUrl(s.liveUrl)).catch(() => {});
  }, [version]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  // Refreshes only the menu badges (e.g. after Orders marks orders as seen), without reloading the open view.
  const [badgeTick, setBadgeTick] = useState(0);
  const refreshBadges = useCallback(() => setBadgeTick((t) => t + 1), []);

  useEffect(() => {
    api<{ unread: number }>("/api/overview").then((o) => setUnread(o.unread)).catch(() => {});
    api<{ apps: AppDef[] }>("/api/apps").then((r) => setApps(r.apps)).catch(() => {});
    api<{ apps: { id: string; status: string; screens: { id: string; label: string; placement: string }[] }[] }>("/api/mcp-apps")
      .then((r) => setAppScreens(r.apps.filter((a) => a.status === "active").flatMap((a) => a.screens.filter((s) => s.placement === "menu").map((s) => ({ section: `mcp:${a.id}/${s.id}` as Section, label: s.label })))))
      .catch(() => {});
    api<{ commerce: CommerceInfo; store: { title: string | null; logo: { url: string | null } | null; favicon: { url: string; custom: boolean } }; assistant: { enabled: boolean; key: string | null }; reviews: { enabled: boolean } }>("/api/settings")
      .then((s) => {
        setSiteTitle(s.store.title);
        setCommerce(s.commerce);
        setAssistantOn(s.assistant.enabled && s.assistant.key !== null);
        if (s.reviews.enabled) api<{ pending: number }>("/api/reviews").then((r) => setReviewsWaiting(r.pending)).catch(() => {});
        else setReviewsWaiting(null);
        // The store's mark beside its name: the square browser icon, else the logo, else initials.
        setStoreIcon(s.store.favicon.custom ? s.store.favicon.url : (s.store.logo?.url ?? null));
      })
      .catch(() => {});
  }, [version, badgeTick]);

  let view: React.ReactNode;
  if (section.startsWith("mcp:")) {
    const [appId, screenId] = section.slice(4).split("/");
    view = <McpAppView key={section} appId={appId!} screenId={screenId} version={version} onNavigate={setSection} onChange={refresh} />;
  } else if (section.startsWith("app:")) view = <AppView key={section} slug={section.slice(4)} version={version} onChange={refresh} />;
  else if (section === "orders") view = <OrdersView version={version} onSeen={refreshBadges} />;
  else if (section === "website") view = <WebsiteView version={version} />;
  else if (section === "products") view = <ProductsView version={version} onChange={refresh} />;
  else if (section === "themes") view = <ThemesView storeName={storeName} onApplied={refresh} />;
  else if (section === "apps") view = <AppsView version={version} onNavigate={setSection} onChange={refresh} />;
  else if (section === "settings") view = <SettingsView onSaved={refresh} />;
  else if (section === "assistant") view = <ShopAssistantView version={version} onNavigate={setSection} />;
  else if (section === "customers") view = <CustomersView version={version} />;
  else if (section === "history") view = <HistoryView version={version} onChange={refresh} />;
  else if (section === "discounts") view = <DiscountsView version={version} onNavigate={setSection} />;
  else if (section === "reviews") view = <ReviewsView version={version} onNavigate={setSection} onChange={refreshBadges} />;
  else if (section === "setup") view = <SetupView onDone={() => setSection("home")} onChange={refresh} />;
  else if (section === "code")
    view = (
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading the editor…</p>}>
        <CodeView version={version} onChange={refresh} />
      </Suspense>
    );
  else view = <HomeView storeName={storeName} version={version} onNavigate={setSection} />;

  return (
    <CommerceContext.Provider value={commerce}>
    <TooltipProvider delayDuration={300}>
      {/* Menu | the open view. The assistant floats over the page from the right and can be hidden. Narrow screens stack the menu on top. */}
      <div
        className="grid h-full grid-cols-[240px_minmax(0,1fr)] bg-background *:min-w-0 max-[900px]:h-auto max-[900px]:min-h-full max-[900px]:grid-cols-1 max-[900px]:grid-rows-[auto_1fr]"
        style={{ "--agent-w": `${agentWidth}px` } as React.CSSProperties}
      >
        <Menu storeName={storeName} storeIcon={storeIcon} apps={apps} section={section} unread={unread} reviews={reviewsWaiting} siteUrl={siteUrl} assistant={assistantOn} appScreens={appScreens} glowing={focus ? (focus.section as Section) : null} onSelect={setSection} />
        <main className="view @container relative min-w-0 overflow-y-auto px-(--view-x) py-(--view-y) [--view-x:1.75rem] [--view-y:1.5rem] max-[900px]:[--view-x:1rem] max-[900px]:[--view-y:1.25rem]">
          <AgentFocusContext.Provider value={focus}>{view}</AgentFocusContext.Provider>
        </main>
      </div>
      {/* Stays mounted while hidden (slid off to the right), so the conversation survives. */}
      <div
        id="assistant"
        inert={!agentOpen}
        aria-hidden={!agentOpen}
        className={cn(
          "fixed top-3 right-3 bottom-3 z-40 flex w-(--agent-w) max-w-[calc(100vw-24px)] transition-transform duration-200 ease-out motion-reduce:transition-none",
          agentOpen ? "translate-x-0" : "pointer-events-none translate-x-[calc(100%+24px)]",
        )}
        style={{ "--agent-w": `${agentWidth}px` } as React.CSSProperties}
      >
        {/* The left edge drags to resize. */}
        <div className="absolute inset-y-0 -left-3 grid w-3 *:min-h-0">
          <ResizeHandle width={agentWidth} onResize={setAgentWidth} />
        </div>
        <div className="grid min-h-0 flex-1 overflow-hidden rounded-2xl border bg-background shadow-(--panel-shadow)">
          <AgentPane storeName={storeName} onActions={refresh} onClose={() => toggleAgent(false)} onFocus={onFocus} />
        </div>
      </div>
      {!agentOpen && (
        <button
          type="button"
          onClick={() => toggleAgent(true)}
          aria-expanded="false"
          aria-controls="assistant"
          className="fixed right-6 bottom-6 z-40 flex h-12 items-center gap-2 rounded-full border bg-background pr-5 pl-4 text-sm font-medium shadow-[0_10px_30px_-12px_rgb(0_0_0/0.3)] transition hover:shadow-[0_14px_34px_-12px_rgb(0_0_0/0.4)]"
        >
          <SparklesIcon className="size-4.5 text-brand" />
          Ask the assistant
        </button>
      )}
      <Toaster position="bottom-left" />
    </TooltipProvider>
    </CommerceContext.Provider>
  );
}

const AGENT_OPEN_KEY = "opensell.agentOpen";

function readAgentOpen(): boolean {
  try {
    return localStorage.getItem(AGENT_OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}
