import { useEffect, useState } from "react";
import { useCommerce } from "../CommerceContext.tsx";
import type { Order } from "@opensell/data";
import { api, money } from "../../lib/client.ts";
import { ExternalLinkIcon, TruckIcon } from "lucide-react";
import { ButtonGroup } from "@/components/ui/button-group";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard, StatGrid } from "@/components/layout/StatCard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { StripeSetup } from "./Setup.tsx";

type Row = Omit<Order, "createdAt" | "shippedAt"> & { createdAt: string; shippedAt?: string | null; isNew: boolean };

interface Summary {
  currency: string;
  today: { count: number; revenue: number };
  last30: { count: number; revenue: number; capped: boolean };
}

interface Page {
  stripeConfigured: boolean;
  orders: Row[];
  next: string | null;
  summary: Summary | null;
  error?: string;
}

const statusLabel: Record<string, string> = { paid: "Paid", unpaid: "Awaiting payment", no_payment_required: "Free" };

function when(iso: string) {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return today
    ? `Today, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

/** Orders, live from the payment provider (Stripe or Square). Opening the view clears the "new orders" badge. */
export function OrdersView({ version, onSeen }: { version: number; onSeen: () => void }) {
  const commerce = useCommerce();
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [shipping, setShipping] = useState<Row | null>(null);

  useEffect(() => {
    let live = true;
    api<Page>("/api/orders")
      .then((p) => {
        if (!live) return;
        setPage(p);
        setError(null);
        if (p.orders.some((o) => o.isNew)) api("/api/orders/seen", { method: "POST" }).then(onSeen, () => {});
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [version, onSeen]);

  async function more() {
    if (!page?.next) return;
    setLoadingMore(true);
    try {
      const p = await api<Page>(`/api/orders?after=${encodeURIComponent(page.next)}`);
      setPage({ ...page, orders: [...page.orders, ...p.orders], next: p.next });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  }

  const s = page?.summary;
  return (
    <>
      <PageHeader title="Orders" />

      {(error || page?.error) && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error ?? page?.error}</AlertDescription>
        </Alert>
      )}
      {page && !page.stripeConfigured && <StripeSetup />}

      {s && (
        <StatGrid>
          <StatCard label="Today" value={money(s.today.revenue, s.currency)} note={`${s.today.count} ${s.today.count === 1 ? "order" : "orders"}`} />
          <StatCard
            label="Last 30 days"
            value={`${money(s.last30.revenue, s.currency)}${s.last30.capped ? "+" : ""}`}
            note={`${s.last30.count}${s.last30.capped ? "+" : ""} paid orders`}
          />
        </StatGrid>
      )}

      {page?.stripeConfigured && page.orders.length === 0 && !page.error && (
        <EmptyState title="No orders yet">Orders appear here as soon as a customer pays through your site's cart or a checkout link.</EmptyState>
      )}

      {page && page.orders.length > 0 && (
        <>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table className="table-fixed">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Customer</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead className="w-28">Status</TableHead>
                  <TableHead className="w-28">Date</TableHead>
                  <TableHead className="w-28 text-right">Amount</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.orders.map((o) => (
                  <TableRow key={o.id} className={cn(o.isNew && "bg-muted/40")}>
                    <TableCell className="py-3 pl-4">
                      <div className="flex min-w-0 items-center gap-2">
                        {o.isNew && <Badge className="shrink-0">New</Badge>}
                        <div className="min-w-0">
                          <p className="truncate font-medium">{o.customerName ?? o.customerEmail ?? "Guest customer"}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {o.number && <span className="font-mono">#{o.number}</span>}
                            {o.number && o.customerName && o.customerEmail && " · "}
                            {o.customerName && o.customerEmail}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className="truncate text-muted-foreground">
                        {o.lineItems.length ? o.lineItems.map((li) => (li.quantity > 1 ? `${li.quantity} × ${li.description}` : li.description)).join(", ") : "No items"}
                      </p>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant={o.paymentStatus === "paid" ? "secondary" : "outline"} className={cn(o.paymentStatus !== "paid" && "text-amber-700")}>
                          {statusLabel[o.paymentStatus] ?? o.paymentStatus}
                        </Badge>
                        {o.mode === "subscription" && <Badge variant="outline">Subscription</Badge>}
                        {o.shippedAt && <Badge variant="outline">Shipped</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{when(o.createdAt)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{money(o.amountTotal, o.currency)}</TableCell>
                    <TableCell className="pr-4 text-right">
                      <ButtonGroup className="justify-end">
                        {o.paymentStatus !== "unpaid" && (
                          <Button variant="outline" size="icon-sm" onClick={() => setShipping(o)} aria-label="Shipping" title={o.shippedAt ? "Shipped: edit tracking" : "Mark as shipped"}>
                            <TruckIcon className={cn(o.shippedAt && "text-emerald-600")} />
                          </Button>
                        )}
                        <Button variant="outline" size="icon-sm" asChild>
                          <a href={o.dashboardUrl} target="_blank" rel="noreferrer" aria-label={`Open in ${commerce.label}`} title={`Open in ${commerce.label}`}>
                            <ExternalLinkIcon />
                          </a>
                        </Button>
                      </ButtonGroup>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ShippingDialog
            order={shipping}
            onClose={() => setShipping(null)}
            onSaved={(updated) => {
              setPage((p) => (p ? { ...p, orders: p.orders.map((o) => (o.id === updated.id ? { ...o, shippedAt: updated.shippedAt, trackingUrl: updated.trackingUrl } : o)) } : p));
              setShipping(null);
            }}
          />
          {page.next && (
            <div className="mt-4 flex justify-center">
              <Button variant="outline" onClick={more} disabled={loadingMore}>
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

const regionNames = new Intl.DisplayNames(undefined, { type: "region" });
function addressLines(a: NonNullable<Order["shippingAddress"]>) {
  const cityLine = [a.city, [a.state, a.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [a.name, a.line1, a.line2, cityLine, a.country ? (regionNames.of(a.country) ?? a.country) : null].filter((l): l is string => Boolean(l));
}

/** Mark an order shipped, with an optional tracking link the shopper sees on "find your order". */
function ShippingDialog({ order, onClose, onSaved }: { order: Row | null; onClose: () => void; onSaved: (o: Row) => void }) {
  const [tracking, setTracking] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setTracking(order?.trackingUrl ?? "");
    setError(null);
  }, [order]);

  async function save(shipped: boolean) {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ order: Row }>(`/api/orders/${encodeURIComponent(order.id)}/shipping`, { method: "POST", body: JSON.stringify({ shipped, trackingUrl: tracking.trim() }) });
      onSaved({ ...order, shippedAt: res.order.shippedAt ?? null, trackingUrl: res.order.trackingUrl ?? null });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={order !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{order?.shippedAt ? "Shipped" : "Mark as shipped"}</DialogTitle>
          <DialogDescription>
            {order?.number ? `Order #${order.number}` : "This order"}
            {order?.customerName || order?.customerEmail ? ` for ${order.customerName ?? order.customerEmail}` : ""}. The customer sees this when they look up their order on your site or ask the shopping assistant.
          </DialogDescription>
        </DialogHeader>
        {order?.shippingAddress && (
          <div className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            <p className="mb-1 text-xs text-muted-foreground">Ship to</p>
            <address className="not-italic">{addressLines(order.shippingAddress).map((l) => <p key={l}>{l}</p>)}</address>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="ship-tracking">Tracking link (optional)</Label>
          <Input id="ship-tracking" value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="https://…" />
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          {order?.shippedAt && (
            <Button variant="outline" disabled={busy} onClick={() => save(false)}>
              Mark as not shipped
            </Button>
          )}
          <Button disabled={busy} onClick={() => save(true)}>
            {busy ? "Saving…" : order?.shippedAt ? "Save" : "Mark as shipped"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
