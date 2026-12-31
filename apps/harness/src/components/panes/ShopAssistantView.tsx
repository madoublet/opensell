import { SettingsIcon } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard, StatGrid } from "@/components/layout/StatCard";
import { modelDisplayName } from "../ModelBadge.tsx";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { Section } from "./Menu.tsx";
import { useFetch } from "./useFetch.ts";

interface Data {
  enabled: boolean;
  name: string;
  model: string;
  dailyLimit: number;
  keySource: "own" | "app" | null;
  published: boolean;
  daily: { day: string; messages: number; cost: number }[];
  totals: { messages: number; cost: number; today: number };
  recent: { id: string; at: string; question: string; answer: string; tools: string[]; cost: number }[];
  spend: { label: string | null; limit: number | null; usage: number | null } | null;
  notes: string[];
}

const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** Dollars, with enough decimals for fractions of a cent. */
const usd = (n: number) => (n === 0 ? "$0" : n < 0.0001 ? "<$0.0001" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const when = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `Today, ${time}` : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
};
const toolLabels: Record<string, string> = {
  search_products: "Searched products",
  get_product: "Product details",
  search_store_info: "Store info",
  show_products: "Showed products",
  add_to_cart: "Added to cart",
  look_up_order: "Order lookup",
};

/** The storefront's shopping assistant: how much it's used, what it costs, and what shoppers ask. */
export function ShopAssistantView({ version, onNavigate }: { version: number; onNavigate: (s: Section) => void }) {
  const { data, error } = useFetch<Data>("/api/shop-assistant", [version]);
  const config = { messages: { label: "Messages", color: "var(--foreground)" } } satisfies ChartConfig;

  return (
    <>
      <PageHeader
        title={data?.name ?? "Shopping assistant"}
        actions={
          <Button variant="outline" onClick={() => onNavigate("settings")}>
            <SettingsIcon /> Settings
          </Button>
        }
      />
      {(error || (data?.notes.length ?? 0) > 0) && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error ?? data?.notes.join(" ")}</AlertDescription>
        </Alert>
      )}
      {data && !data.published && (
        <EmptyState title="Publish your website to see usage">The assistant works in your site's preview, but only conversations on your live site are counted here.</EmptyState>
      )}
      {data?.published && (
        <>
          <StatGrid>
            <StatCard label="Messages, last 30 days" value={data.totals.messages.toLocaleString()} note={`${data.totals.today} today of ${data.dailyLimit.toLocaleString()} a day`} />
            <StatCard label="Cost, last 30 days" value={usd(data.totals.cost)} note={`${data.totals.messages ? `About ${usd(data.totals.cost / data.totals.messages)} a message` : "Nothing yet"} · ${modelDisplayName(data.model)}`} />
            <StatCard
              label={data.keySource === "own" ? "Store key spend" : "OpenRouter key spend"}
              value={data.spend?.usage != null ? usd(data.spend.usage) : "–"}
              note={data.spend ? (data.spend.limit != null ? `of a ${usd(data.spend.limit)} limit` : "No limit set") : data.keySource ? "Couldn't check the key" : "No key yet"}
            />
          </StatGrid>

          <Card className="mb-4 gap-3">
            <CardHeader>
              <CardDescription>Messages per day</CardDescription>
              <CardTitle className="text-xl tabular-nums">{data.totals.messages.toLocaleString()}</CardTitle>
            </CardHeader>
            <CardContent>
              <ChartContainer config={config} className="aspect-auto h-44 w-full">
                <BarChart data={data.daily} margin={{ left: 0, right: 0, top: 4 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={shortDay} />
                  <YAxis tickLine={false} axisLine={false} width={44} allowDecimals={false} />
                  <ChartTooltip
                    cursor={{ fill: "var(--muted)" }}
                    content={
                      <ChartTooltipContent
                        labelFormatter={(_, payload) => shortDay(String(payload?.[0]?.payload?.day ?? ""))}
                        formatter={(value, _name, item) => (
                          <span className="font-medium tabular-nums">
                            {Number(value).toLocaleString()} messages · {usd(Number(item.payload?.cost ?? 0))}
                          </span>
                        )}
                      />
                    }
                  />
                  <Bar dataKey="messages" fill="var(--color-messages)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ChartContainer>
            </CardContent>
          </Card>

          <Card className="gap-0 py-0">
            <CardHeader className="border-b py-5">
              <CardTitle>Recent questions</CardTitle>
              <CardDescription>What shoppers asked in the last 30 days. Email addresses and order numbers are hidden.</CardDescription>
            </CardHeader>
            <CardContent className="divide-y px-6">
              {data.recent.length === 0 && <p className="py-6 text-sm text-muted-foreground">{data.enabled ? "No questions yet." : "The assistant is off. Turn it on in Settings → Assistant."}</p>}
              {data.recent.map((e) => (
                <div key={e.id} className="space-y-2 py-4">
                  <div className="flex items-baseline justify-between gap-4">
                    <p className="font-medium">{e.question}</p>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(e.at)}</span>
                  </div>
                  {e.answer && <p className="line-clamp-3 text-sm whitespace-pre-line text-muted-foreground">{e.answer.replace(/\*\*/g, "")}</p>}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {e.tools.map((t) => (
                      <Badge key={t} variant="outline" className="font-normal">
                        {toolLabels[t] ?? t}
                      </Badge>
                    ))}
                    <span className="ml-auto text-xs text-muted-foreground tabular-nums">{usd(e.cost)}</span>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
