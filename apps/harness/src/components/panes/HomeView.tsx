import { useState } from "react";
import { useCommerce } from "../CommerceContext.tsx";
import { PendingImage } from "../PendingImage.tsx";
import { GlobeIcon, InfoIcon } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import type { Analytics, Metrics } from "../../lib/analytics.ts";
import type { StoreReport } from "../../lib/store-analytics.ts";
import { money } from "../../lib/client.ts";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard, StatGrid } from "@/components/layout/StatCard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Section } from "./Menu.tsx";
import { StripeSetup } from "./Setup.tsx";
import { useFetch } from "./useFetch.ts";

type Data = StoreReport;

const change = (now: number, before: number) => (before > 0 ? (now - before) / before : null);
const pct = (n: number | null) => (n == null ? "—" : `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%`);
const count = (n: number) => n.toLocaleString();
const shortDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const deviceNames: Record<string, string> = { desktop: "Desktop", mobile: "Mobile", tablet: "Tablet" };
const countryName = (code: string) => {
  try {
    return new Intl.DisplayNames(undefined, { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
};

/** Home: the store at a glance, for the last 7, 30 or 90 days against the period before. */
export function HomeView(props: { storeName: string; version: number; onNavigate: (s: Section) => void }) {
  const commerce = useCommerce();
  const [days, setDays] = useState("30");
  const { data, error } = useFetch<Data>(`/api/analytics?days=${days}`, [props.version]);
  const a = data?.analytics;
  const cur = a?.currency ?? "usd";

  return (
    <>
      <PageHeader
        title={props.storeName}
        actions={
          <Button variant="outline" onClick={() => props.onNavigate("website")}>
            <GlobeIcon /> View site
          </Button>
        }
      />

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {data && !data.stripeConfigured && <StripeSetup />}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <ToggleGroup type="single" variant="outline" size="sm" value={days} onValueChange={(v) => v && setDays(v)} aria-label="Period">
          <ToggleGroupItem value="7" className="px-3">
            7 days
          </ToggleGroupItem>
          <ToggleGroupItem value="30" className="px-3">
            30 days
          </ToggleGroupItem>
          <ToggleGroupItem value="90" className="px-3">
            90 days
          </ToggleGroupItem>
        </ToggleGroup>
        <span className="text-xs text-muted-foreground">Compared with the {days} days before</span>
      </div>

      {a && (
        <div className="@container">
          <StatGrid>
            <Kpi label="Revenue" value={money(a.totals.revenue, cur)} m="revenue" a={a} />
            <Kpi label="Orders" value={count(a.totals.orders)} m="orders" a={a} />
            <Kpi label="Visitors" value={count(a.totals.visitors)} m="visitors" a={a} />
            <StatCard label="Conversion" value={pct(a.totals.conversion)} note="of visitors placed an order" />
          </StatGrid>

          {!a.hasSiteData && (
            <Alert className="mb-4">
              <InfoIcon />
              <AlertDescription>Visitor and page-view stats are recorded by your site from now on, so these fill in over the coming days.</AlertDescription>
            </Alert>
          )}

          <div className="mb-4 grid gap-4 @[640px]:grid-cols-2">
            <DailyChart title="Revenue" total={money(a.totals.revenue, cur)} data={a.daily} dataKey="revenue" format={(v) => money(v, cur)} />
            <DailyChart title="Visitors" total={`${count(a.totals.visitors)} · ${count(a.totals.pageviews)} page views`} data={a.daily} dataKey="visitors" format={count} />
          </div>

          <div className="mb-4 grid gap-4 @[860px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card className="gap-4">
              <CardHeader>
                <CardTitle>Shopping activity</CardTitle>
                <CardDescription>From visit to order</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList
                  rows={[
                    { label: "Visitors", value: a.funnel.visitors },
                    { label: "Product views", value: a.funnel.productViews },
                    { label: "Added to cart", value: a.funnel.addToCart },
                    { label: "Started checkout", value: a.funnel.checkouts },
                    { label: "Orders", value: a.funnel.orders },
                  ]}
                />
              </CardContent>
            </Card>
            <Card className="gap-0 pb-0">
              <CardHeader className="pb-4">
                <CardTitle>Top products</CardTitle>
                <CardDescription>Views and cart adds on your site, sales from Stripe</CardDescription>
              </CardHeader>
              <CardContent className="px-0">
                {a.topProducts.length === 0 ? (
                  <p className="px-6 pb-6 text-sm text-muted-foreground">No product views or sales in this period yet.</p>
                ) : (
                  <Table className="table-fixed">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="pl-6">Product</TableHead>
                        <TableHead className="w-16 text-right">Views</TableHead>
                        <TableHead className="w-16 text-right">In cart</TableHead>
                        <TableHead className="w-14 text-right">Sold</TableHead>
                        <TableHead className="w-24 pr-6 text-right">Revenue</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {a.topProducts.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell className="py-2.5 pl-6">
                            <div className="flex min-w-0 items-center gap-2.5">
                              {p.image ? <PendingImage src={p.image} className="size-8 shrink-0 rounded-md border" /> : <div className="size-8 shrink-0 rounded-md border bg-muted" />}
                              <span className="truncate font-medium">{p.name}</span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{count(p.views)}</TableCell>
                          <TableCell className="text-right tabular-nums">{count(p.addToCart)}</TableCell>
                          <TableCell className="text-right tabular-nums">{count(p.units)}</TableCell>
                          <TableCell className="pr-6 text-right font-medium tabular-nums">{money(p.revenue, cur)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="mb-4 grid gap-4 @[700px]:grid-cols-2 @[1100px]:grid-cols-4">
            <ListCard title="Top pages" empty="No page views yet." rows={a.topPages.map((p) => ({ label: p.label, value: p.views, title: p.path }))} />
            <ListCard title="Where visitors come from" empty="No visits yet." rows={a.referrers.map((r) => ({ label: r.source === "(direct)" ? "Direct" : r.source, value: r.visits }))} />
            <ListCard title="Devices" empty="No visits yet." rows={a.devices.map((d) => ({ label: deviceNames[d.device] ?? d.device, value: d.visits }))} />
            <ListCard title="Countries" empty="No visits yet." rows={a.countries.map((c) => ({ label: countryName(c.country), value: c.visits }))} />
          </div>

          <StatGrid>
            <Kpi label="Avg. order" value={a.totals.orders ? money(a.totals.aov, cur) : "—"} m="aov" a={a} />
            <Kpi label="Product views" value={count(a.totals.productViews)} m="productViews" a={a} />
            {data?.stats && (
              <>
                <StatCard
                  label="After fees & refunds"
                  value={money(data.stats.net, data.stats.currency)}
                  note={`${money(data.stats.fees, data.stats.currency)} fees · ${money(data.stats.refunds, data.stats.currency)} refunded`}
                />
                {commerce.capabilities.balance && (
                  <StatCard label="On the way to your bank" value={money(data.stats.balance.pending, data.stats.currency)} note={`${money(data.stats.balance.available, data.stats.currency)} available now`} />
                )}
                {commerce.capabilities.subscriptions && (
                  <StatCard
                    label="Subscriptions"
                    value={count(data.stats.subscriptions.active)}
                    note={`${money(data.stats.subscriptions.mrr, data.stats.currency)} a month${data.stats.subscriptions.canceled ? ` · ${data.stats.subscriptions.canceled} cancelled` : ""}`}
                  />
                )}
                <StatCard label="New customers" value={count(data.stats.newCustomers)} note={`${count(data.stats.newOptIns)} agreed to marketing email`} />
              </>
            )}
            <StatCard
              label="Sign-ups"
              value={count(data?.signups.reduce((n, s) => n + s.count, 0) ?? 0)}
              note={data?.signups.length ? data.signups.map((s) => `${s.count} ${s.label.toLowerCase()}`).join(" · ") : "From your website forms"}
            />
            <StatCard label="Assistant cost" value={`$${(data?.aiSpend ?? 0).toFixed(2)}`} note="AI spend this period" />
          </StatGrid>

          {data && data.problems.length > 0 && <p className="text-xs text-muted-foreground">Some figures couldn't be loaded: {data.problems.join("; ")}</p>}
        </div>
      )}
    </>
  );
}

function Kpi(props: { label: string; value: string; m: keyof Metrics; a: Analytics }) {
  const now = props.a.totals[props.m] ?? 0;
  const before = props.a.previous[props.m] ?? 0;
  const delta = change(Number(now), Number(before));
  const note = delta != null ? "vs previous" : Number(now) > 0 ? "None the period before" : "Nothing yet";
  return <StatCard label={props.label} value={props.value} change={delta} note={note} />;
}

/** One measure per day as bars (single series: no legend; the title names it). */
function DailyChart(props: { title: string; total: string; data: Analytics["daily"]; dataKey: "revenue" | "visitors"; format: (v: number) => string }) {
  const config = { [props.dataKey]: { label: props.title, color: "var(--foreground)" } } satisfies ChartConfig;
  const data = props.dataKey === "revenue" ? props.data.map((d) => ({ ...d, revenue: d.revenue / 100 })) : props.data;
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardDescription>{props.title}</CardDescription>
        <CardTitle className="text-xl tabular-nums">{props.total}</CardTitle>
      </CardHeader>
      <CardContent>
        <ChartContainer config={config} className="aspect-auto h-44 w-full">
          <BarChart data={data} margin={{ left: 0, right: 0, top: 4 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={shortDay} />
            <YAxis tickLine={false} axisLine={false} width={44} allowDecimals={false} tickFormatter={(v: number) => (props.dataKey === "revenue" ? `$${v >= 1000 ? `${Math.round(v / 1000)}k` : v}` : String(v))} />
            <ChartTooltip
              cursor={{ fill: "var(--muted)" }}
              content={
                <ChartTooltipContent
                  labelFormatter={(_, payload) => shortDay(String(payload?.[0]?.payload?.day ?? ""))}
                  formatter={(value) => (
                    <span className="font-medium tabular-nums">{props.dataKey === "revenue" ? props.format(Math.round(Number(value) * 100)) : props.format(Number(value))}</span>
                  )}
                />
              }
            />
            <Bar dataKey={props.dataKey} fill={`var(--color-${props.dataKey})`} radius={[4, 4, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

/** Horizontal bars, one hue, labelled values (the numbers carry meaning, the bars the shape). */
function BarList({ rows }: { rows: { label: string; value: number; title?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.title ?? r.label} className="relative flex items-center justify-between gap-3 overflow-hidden rounded-md px-2.5 py-1.5 text-sm" title={`${r.title ?? r.label}: ${r.value.toLocaleString()}`}>
          {r.value > 0 && <span className="absolute inset-y-0 left-0 rounded-md bg-muted" style={{ width: `${(r.value / max) * 100}%` }} aria-hidden="true" />}
          <span className="relative truncate">{r.label}</span>
          <span className="relative shrink-0 font-medium tabular-nums">{r.value.toLocaleString()}</span>
        </li>
      ))}
    </ul>
  );
}

function ListCard(props: { title: string; rows: { label: string; value: number; title?: string }[]; empty: string }) {
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-sm">{props.title}</CardTitle>
      </CardHeader>
      <CardContent>{props.rows.length ? <BarList rows={props.rows} /> : <p className="text-sm text-muted-foreground">{props.empty}</p>}</CardContent>
    </Card>
  );
}
