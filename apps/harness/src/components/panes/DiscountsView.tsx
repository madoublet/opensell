import { useState } from "react";
import { cn } from "@/lib/utils";
import type { Discount } from "@opensell/data";
import { CopyIcon, PlusIcon, ShuffleIcon } from "lucide-react";
import { toast } from "sonner";
import { api, money } from "../../lib/client.ts";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCommerce } from "../CommerceContext.tsx";
import { StripeSetup } from "./Setup.tsx";
import type { Section } from "./Menu.tsx";
import { useFetch } from "./useFetch.ts";

interface Data {
  stripeConfigured: boolean;
  discounts: Discount[];
  products: { id: string; name: string }[];
  currency?: string;
  checkoutAllows?: boolean;
  error?: string;
}

const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** What a code takes off, in words: "20% off", "$10.00 off every payment". */
function describe(d: Discount): string {
  const off = d.percentOff != null ? `${d.percentOff}% off` : `${money(d.amountOff ?? 0, d.currency)} off`;
  const forSubs = d.duration === "forever" ? " every payment" : d.duration === "repeating" ? ` for ${d.durationInMonths} months` : "";
  return off + forSubs;
}

function limits(d: Discount, products: Data["products"]): string {
  const parts: string[] = [];
  if (d.productIds) parts.push(d.productIds.map((id) => products.find((p) => p.id === id)?.name ?? "a product").join(", "));
  if (d.minimumAmount) parts.push(`orders over ${money(d.minimumAmount, d.currency)}`);
  if (d.firstTimeOnly) parts.push("first order only");
  return parts.join(" · ") || "Whole order";
}

/** Discount codes shoppers type at checkout. They live in Stripe (promotion codes); Open Sell makes and lists them. */
export function DiscountsView({ version, onNavigate }: { version: number; onNavigate: (s: Section) => void }) {
  const [tick, setTick] = useState(0);
  const { data, error } = useFetch<Data>("/api/discounts", [version, tick]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(d: Discount) {
    setBusy(d.id);
    try {
      await api(`/api/discounts/${d.id}`, { method: "PATCH", body: JSON.stringify({ active: !d.active }) });
      toast.success(d.active ? `${d.code} is off. Shoppers can't use it any more.` : `${d.code} is on again.`);
      setTick((t) => t + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  if (data && !data.stripeConfigured)
    return (
      <>
        <PageHeader title="Discounts" />
        <StripeSetup />
      </>
    );

  return (
    <>
      <PageHeader
        title="Discounts"
        actions={
          <Button variant="outline" onClick={() => setAdding(true)} disabled={!data}>
            <PlusIcon /> Add discount
          </Button>
        }
      />
      {(error || data?.error) && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error ?? data?.error}</AlertDescription>
        </Alert>
      )}
      {data && data.checkoutAllows === false && (
        <Alert className="mb-4">
          <AlertDescription>
            Checkout isn't showing the code box: turn on "Discount codes at checkout" in{" "}
            <button type="button" className="underline" onClick={() => onNavigate("settings")}>
              Settings → Cart
            </button>
            .
          </AlertDescription>
        </Alert>
      )}
      {data && data.discounts.length === 0 && (
        <EmptyState title="No discount codes yet" action={<Button variant="outline" onClick={() => setAdding(true)}><PlusIcon /> Add discount</Button>}>
          <p>Make a code like WELCOME10 for 10% off. Shoppers enter it at checkout. You can limit it to some products, a number of uses, a date, a minimum order or first-time customers.</p>
        </EmptyState>
      )}
      {data && data.discounts.length > 0 && (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Code</TableHead>
                <TableHead>Discount</TableHead>
                <TableHead>Applies to</TableHead>
                <TableHead>Used</TableHead>
                <TableHead>Ends</TableHead>
                <TableHead className="pr-4 text-right">On</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.discounts.map((d) => {
                const expired = d.expiresAt !== null && Date.parse(d.expiresAt) < Date.now();
                const usedUp = d.maxRedemptions !== null && d.timesRedeemed >= d.maxRedemptions;
                return (
                  <TableRow key={d.id} className={cn(!d.active && "text-muted-foreground")}>
                    <TableCell className="pl-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-medium">{d.code}</span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Copy ${d.code}`}
                          title="Copy"
                          onClick={() => navigator.clipboard.writeText(d.code).then(() => toast.success(`Copied ${d.code}`))}
                        >
                          <CopyIcon />
                        </Button>
                        {d.active && (expired || usedUp) && <Badge variant="secondary">{expired ? "Expired" : "Used up"}</Badge>}
                      </div>
                    </TableCell>
                    <TableCell>{describe(d)}</TableCell>
                    <TableCell className="max-w-64 truncate" title={limits(d, data.products)}>
                      {limits(d, data.products)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {d.timesRedeemed}
                      {d.maxRedemptions !== null ? ` of ${d.maxRedemptions}` : ""}
                    </TableCell>
                    <TableCell>{d.expiresAt ? date(d.expiresAt) : "Never"}</TableCell>
                    <TableCell className="pr-4 text-right">
                      <Switch checked={d.active} disabled={busy === d.id} onCheckedChange={() => void toggle(d)} aria-label={d.active ? `Turn ${d.code} off` : `Turn ${d.code} on`} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {adding && data && <AddDiscount data={data} onClose={() => setAdding(false)} onAdded={() => (setAdding(false), setTick((t) => t + 1))} />}
    </>
  );
}

const randomCode = () => {
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => letters[b % letters.length]).join("");
};

function AddDiscount({ data, onClose, onAdded }: { data: Data; onClose: () => void; onAdded: () => void }) {
  const currency = data.currency ?? "usd";
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  const [scope, setScope] = useState<"all" | "some">("all");
  const [products, setProducts] = useState<string[]>([]);
  const [duration, setDuration] = useState<"once" | "forever" | "repeating">("once");
  const [months, setMonths] = useState("3");
  const [maxUses, setMaxUses] = useState("");
  const [expires, setExpires] = useState("");
  const [minimum, setMinimum] = useState("");
  const [firstTime, setFirstTime] = useState(false);
  const commerce = useCommerce();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const n = Number(value);
    try {
      const d = await api<Discount>("/api/discounts", {
        method: "POST",
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          ...(kind === "percent" ? { percentOff: n } : { amountOff: Math.round(n * 100), currency }),
          duration,
          ...(duration === "repeating" ? { durationInMonths: Number(months) } : {}),
          ...(scope === "some" ? { productIds: products } : {}),
          ...(maxUses ? { maxRedemptions: Number(maxUses) } : {}),
          // The end of that day, in the merchant's time zone.
          ...(expires ? { expiresAt: new Date(`${expires}T23:59:59`).toISOString() } : {}),
          ...(minimum ? { minimumAmount: Math.round(Number(minimum) * 100), currency } : {}),
          firstTimeOnly: firstTime,
        }),
      });
      toast.success(`${d.code} is ready. Shoppers can use it at checkout now.`);
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  const symbol = new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).formatToParts(0).find((p) => p.type === "currency")?.value ?? "$";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={save} className="space-y-5">
          <DialogHeader>
            <DialogTitle>Add discount</DialogTitle>
            <DialogDescription>A code shoppers type at checkout. Codes can't be edited later: turn one off and make another.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="disc-code">Code</Label>
            <div className="flex gap-2">
              <Input id="disc-code" className="font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9_-]/g, ""))} placeholder="WELCOME10" maxLength={40} required autoFocus />
              <Button type="button" variant="outline" size="icon" onClick={() => setCode(randomCode())} aria-label="Make up a code" title="Make up a code">
                <ShuffleIcon />
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <div className="space-y-2">
              <Label htmlFor="disc-value">Takes off</Label>
              <div className="relative">
                {kind === "amount" && <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">{symbol}</span>}
                <Input id="disc-value" type="number" min="0.01" max={kind === "percent" ? 100 : undefined} step="0.01" className={kind === "amount" ? "pl-7" : "pr-8"} value={value} onChange={(e) => setValue(e.target.value)} required />
                {kind === "percent" && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">%</span>}
              </div>
            </div>
            <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
              <SelectTrigger className="w-40" aria-label="Percentage or amount">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="percent">Percentage</SelectItem>
                <SelectItem value="amount">Fixed amount</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Applies to</Label>
            <Select value={scope} onValueChange={(v) => setScope(v as typeof scope)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">The whole order</SelectItem>
                <SelectItem value="some">Only some products</SelectItem>
              </SelectContent>
            </Select>
            {scope === "some" && (
              <div className="max-h-40 space-y-2 overflow-y-auto rounded-md border p-3">
                {data.products.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={products.includes(p.id)} onCheckedChange={(on) => setProducts((list) => (on ? [...list, p.id] : list.filter((x) => x !== p.id)))} />
                    {p.name}
                  </label>
                ))}
              </div>
            )}
          </div>
          {commerce.capabilities.subscriptions && (
          <div className="space-y-2">
            <Label>For subscriptions</Label>
            <div className="flex gap-2">
              <Select value={duration} onValueChange={(v) => setDuration(v as typeof duration)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="once">First payment only</SelectItem>
                  <SelectItem value="forever">Every payment</SelectItem>
                  <SelectItem value="repeating">For some months</SelectItem>
                </SelectContent>
              </Select>
              {duration === "repeating" && <Input type="number" min="1" max="120" className="w-24" value={months} onChange={(e) => setMonths(e.target.value)} aria-label="Months" />}
            </div>
            <p className="text-xs text-muted-foreground">One-off purchases always get it once.</p>
          </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="disc-max">Total uses</Label>
              <Input id="disc-max" type="number" min="1" step="1" placeholder="Unlimited" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="disc-exp">Ends</Label>
              <Input id="disc-exp" type="date" value={expires} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setExpires(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="disc-min">Minimum order</Label>
              <Input id="disc-min" type="number" min="0.01" step="0.01" placeholder="None" value={minimum} onChange={(e) => setMinimum(e.target.value)} />
            </div>
          </div>
          {/* Shopify limits codes to first orders through customer segments, which Open Sell doesn't make. */}
          {commerce.name !== "shopify" && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={firstTime} onCheckedChange={(v) => setFirstTime(v === true)} /> Only for a customer's first order
            </label>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy || !code || !value || (scope === "some" && products.length === 0)}>
              {busy ? "Creating…" : "Create code"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
