import { useEffect, useState } from "react";
import { ArrowRightIcon } from "lucide-react";
import { api } from "../../lib/client.ts";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { GroupCard, type Ready, type Setting } from "./KeysSettings.tsx";

/**
 * First run: type in your keys and go. The AI key is all it takes to start building; Stripe adds
 * products and checkout; hosting can wait until you want the site live. The same settings are in
 * Settings → Keys later.
 */
export function SetupView({ onDone, onChange }: { onDone: () => void; onChange: () => void }) {
  const [state, setState] = useState<{ settings: Setting[]; ready: Ready } | null>(null);
  useEffect(() => void api<{ settings: Setting[]; ready: Ready }>("/api/settings/env").then(setState), []);
  if (!state) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const saved = (next: { settings: Setting[]; ready: Ready }) => {
    setState(next);
    onChange();
  };
  return (
    <div className="[&>*:not(header)]:max-w-3xl">
      <PageHeader
        title="Welcome to Open Sell"
        actions={
          <Button variant="outline" onClick={onDone} disabled={!state.ready.ai}>
            {state.ready.ai ? "Start building" : "Add an AI key to start"} <ArrowRightIcon />
          </Button>
        }
      />
      <div className="space-y-4">
        <GroupCard step={1} group="ai" settings={state.settings} ready={state.ready} onSaved={saved} />
        <GroupCard step={2} group="stripe" settings={state.settings} ready={state.ready} onSaved={saved} />
        <GroupCard step={3} group="hosting" settings={state.settings} ready={state.ready} onSaved={saved} />
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Hosting is optional for now: the Website tab previews your site, and you can publish whenever you're ready.</p>
    </div>
  );
}
