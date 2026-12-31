import { useEffect, useState } from "react";
import { useCommerce } from "../CommerceContext.tsx";
import { TableCard } from "@/components/layout/TableCard";
import type { AppRecord, Customer, Order, Subscription } from "@opensell/data";
import { api, money } from "../../lib/client.ts";
import { ExternalLinkIcon } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StripeSetup } from "./Setup.tsx";

/** One person: the provider's customer records sharing an email, combined (see lib/customers.ts). */
interface Row {
  key: string;
  email: string | null;
  name: string | null;
  ids: string[];
  source: string | null;
  marketingOptIn: boolean;
  joined: string;
  totals: { orders: number; spent: number; currency: string | null };
}

/** Merges a further page into the list: the same person can span pages. */
function mergePeople(rows: Row[], more: Row[]): Row[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  for (const p of more) {
    const r = byKey.get(p.key);
    if (!r) {
      byKey.set(p.key, p);
      continue;
    }
    byKey.set(p.key, {
      ...r,
      name: r.name ?? p.name,
      ids: [...r.ids, ...p.ids],
      source: r.source ?? p.source,
      marketingOptIn: r.marketingOptIn || p.marketingOptIn,
      joined: p.joined < r.joined ? p.joined : r.joined,
      totals: { orders: r.totals.orders + p.totals.orders, spent: r.totals.spent + p.totals.spent, currency: r.totals.currency ?? p.totals.currency },
    });
  }
  return [...byKey.values()];
}

interface Detail {
  customer: Omit<Customer, "createdAt"> & { createdAt: string };
  orders: (Omit<Order, "createdAt"> & { createdAt: string })[];
  subscriptions: (Omit<Subscription, "currentPeriodEnd"> & { currentPeriodEnd: string | null })[];
  records: { app: { slug: string; label: string; labelSingular: string }; record: AppRecord }[];
  stripeRecords: { id: string; createdAt: string; dashboardUrl: string; source: string | null }[];
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** The store's customers, live from the payment provider: buyers from checkout plus everyone added from apps and website forms. */
export function CustomersView({ version }: { version: number }) {
  const commerce = useCommerce();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [lastId, setLastId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api<{ configured: boolean; people: Row[]; hasMore: boolean; lastId: string | null }>(`/api/customers${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`)
        .then((d) => {
          if (!live) return;
          setConfigured(d.configured);
          setRows(d.people);
          setLastId(d.lastId);
          setHasMore(d.hasMore && !query.trim());
          setError(null);
        })
        .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    }, query ? 250 : 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, version]);

  async function more() {
    if (!rows || !lastId) return;
    setLoadingMore(true);
    try {
      const d = await api<{ people: Row[]; hasMore: boolean; lastId: string | null }>(`/api/customers?after=${lastId}`);
      setRows(mergePeople(rows, d.people));
      setLastId(d.lastId);
      setHasMore(d.hasMore);
    } finally {
      setLoadingMore(false);
    }
  }

  if (!configured) return <StripeSetup />;
  // A customer opens on its own page, in place of the list (like products).
  if (open) return <CustomerPage id={open} onBack={() => setOpen(null)} />;

  return (
    <>
      <PageHeader
        title="Customers"
      />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {rows && (
        <TableCard
          search={{ value: query, onChange: setQuery, placeholder: "Search by name or email (3+ letters)", label: "Search customers" }}
          empty={
            rows.length === 0
              ? query
                ? { title: "No matches", text: "Try part of a name or the full email address." }
                : { title: "No customers yet", text: "Customers appear here when someone checks out or signs up through a form on your website." }
              : null
          }
        >
          <Table className="table-fixed">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Customer</TableHead>
                <TableHead className="w-28">Came from</TableHead>
                <TableHead className="w-24">Marketing</TableHead>
                <TableHead className="w-16 text-right">Orders</TableHead>
                <TableHead className="w-24 text-right">Spent</TableHead>
                <TableHead className="w-28 pr-4 text-right">Joined</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.key} className="cursor-pointer" tabIndex={0} onClick={() => setOpen(c.ids[0]!)} onKeyDown={(e) => e.key === "Enter" && setOpen(c.ids[0]!)}>
                  <TableCell className="py-3 pl-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar className="size-8">
                        <AvatarFallback className="text-xs">{initialsOf(c.name || c.email || "?")}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{c.name || c.email || "Unnamed"}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {c.name && c.email ? c.email : ""}
                          {c.ids.length > 1 ? `${c.name && c.email ? " · " : ""}${c.ids.length} ${commerce.label} records` : ""}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="truncate text-muted-foreground">{c.source ?? (c.totals.orders ? "Checkout" : "—")}</TableCell>
                  <TableCell>{c.marketingOptIn ? <Badge>Subscribed</Badge> : <span className="text-xs text-muted-foreground">No</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.totals.orders || "—"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{c.totals.orders ? money(c.totals.spent, c.totals.currency) : "—"}</TableCell>
                  <TableCell className="pr-4 text-right text-muted-foreground">{day(c.joined)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {hasMore && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" onClick={more} disabled={loadingMore}>
            {loadingMore ? "Loading…" : "Show more"}
          </Button>
        </div>
      )}
    </>
  );
}

const initialsOf = (s: string) =>
  s
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

function CustomerPage({ id, onBack }: { id: string; onBack: () => void }) {
  const commerce = useCommerce();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.querySelector(".view")?.scrollTo({ top: 0 });
    api<Detail>(`/api/customers/${id}`)
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  const c = data?.customer;
  return (
    <div className="pb-8 [&>*:not(header)]:max-w-3xl">
      <PageHeader
        back={{ label: "Customers", onClick: onBack }}
        title={c ? c.name || c.email || "Customer" : "Customer"}
        actions={
          c && (
            <Button variant="outline" asChild>
              <a href={c.dashboardUrl} target="_blank" rel="noreferrer">
                <ExternalLinkIcon /> Open in {commerce.label}
              </a>
            </Button>
          )
        }
      />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!data && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {c && data && (
        <div className="space-y-4">
          <DetailCard title="Details">
            <dl className="grid grid-cols-[max-content_1fr] gap-x-8 gap-y-2.5 text-sm">
              <Fact label="Email">{c.email ?? "—"}</Fact>
              {c.phone && <Fact label="Phone">{c.phone}</Fact>}
              <Fact label="Came from">{c.source ?? (data.orders.length ? "Checkout" : "—")}</Fact>
              <Fact label="Marketing email">
                {c.marketingOptIn ? <Badge>Agreed{c.marketingOptInAt ? ` ${day(c.marketingOptInAt)}` : ""}</Badge> : "Not agreed"}
              </Fact>
              <Fact label="Customer since">{day(c.createdAt)}</Fact>
              {Object.entries(c.details).map(([k, v]) => (
                <Fact key={k} label={k.replace(/_/g, " ").replace(/^\w/, (m) => m.toUpperCase())}>
                  {v}
                </Fact>
              ))}
            </dl>
          </DetailCard>

          <DetailCard title="Orders" count={data.orders.length}>
            {data.orders.length === 0 ? (
              <p className="text-sm text-muted-foreground">No orders yet.</p>
            ) : (
              <div className="-mx-6 border-t">
                <Table>
                  <TableBody>
                    {data.orders.map((o) => (
                      <TableRow key={o.id}>
                        <TableCell className="pl-6">
                          <p className="truncate font-medium">{o.lineItems.map((li) => `${li.quantity} × ${li.description}`).join(", ") || "Order"}</p>
                        </TableCell>
                        <TableCell className="w-32 text-muted-foreground">{day(o.createdAt)}</TableCell>
                        <TableCell className="w-28 text-right font-medium tabular-nums">{money(o.amountTotal, o.currency)}</TableCell>
                        <TableCell className="w-14 pr-6 text-right">
                          <Button variant="outline" size="icon-sm" asChild>
                            <a href={o.dashboardUrl} target="_blank" rel="noreferrer" aria-label={`Open in ${commerce.label}`} title={`Open in ${commerce.label}`}>
                              <ExternalLinkIcon />
                            </a>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </DetailCard>

          {data.subscriptions.length > 0 && (
            <DetailCard title="Subscriptions" count={data.subscriptions.length}>
              {data.subscriptions.map((s) => (
                <a key={s.id} href={s.dashboardUrl} target="_blank" rel="noreferrer" className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                  <span className="font-medium">{s.description}</span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Badge variant="secondary">{s.status}</Badge>
                    {money(s.amount, s.currency)}
                    {s.interval ? ` / ${s.interval}` : ""}
                  </span>
                </a>
              ))}
            </DetailCard>
          )}

          {data.records.length > 0 && (
            <DetailCard title="In your apps" count={data.records.length}>
              {data.records.map(({ app, record }) => (
                <a key={record.id} href={`#app:${app.slug}`} className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                  <span className="font-medium">{app.labelSingular.replace(/^\w/, (m) => m.toUpperCase())}</span>
                  <span className="text-xs text-muted-foreground">
                    {day(record.createdAt)}
                    {record.archivedAt ? " · archived" : ""}
                  </span>
                </a>
              ))}
            </DetailCard>
          )}

          {data.stripeRecords.length > 1 && (
            <DetailCard
              title={`${commerce.label} records`}
              count={data.stripeRecords.length}
              description={`${commerce.label} has more than one customer record for this email. Open Sell shows them together here.`}
            >
              {data.stripeRecords.map((r) => (
                <a key={r.id} href={r.dashboardUrl} target="_blank" rel="noreferrer" className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-1.5 font-mono text-xs hover:bg-muted">
                  {r.id}
                  <span className="font-sans text-muted-foreground">{day(r.createdAt)}</span>
                </a>
              ))}
            </DetailCard>
          )}
        </div>
      )}
    </div>
  );
}

function DetailCard(props: { title: string; count?: number; description?: string; children: React.ReactNode }) {
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {props.title}
          {props.count !== undefined && (
            <Badge variant="secondary" className="tabular-nums">
              {props.count}
            </Badge>
          )}
        </CardTitle>
        {props.description && <CardDescription>{props.description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-0.5">{props.children}</CardContent>
    </Card>
  );
}

function Fact(props: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd className="m-0">{props.children}</dd>
    </>
  );
}
