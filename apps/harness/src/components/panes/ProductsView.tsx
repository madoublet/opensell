import { useState } from "react";
import { useCommerce } from "../CommerceContext.tsx";
import { TableCard } from "@/components/layout/TableCard";
import { PendingImage } from "../PendingImage.tsx";
import type { Product } from "@opensell/data";
import { api, money } from "../../lib/client.ts";
import { ExternalLinkIcon, GlobeIcon, LinkIcon, MoreHorizontalIcon, PackageIcon, PlusIcon } from "lucide-react";
import { ButtonGroup } from "@/components/ui/button-group";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ProductForm } from "./ProductForm.tsx";
import { StripeSetup } from "./Setup.tsx";
import { useFetch } from "./useFetch.ts";

export function priceLabel(p: Pick<Product, "unitAmount" | "currency" | "interval"> & { variants?: Product["variants"] }): string | null {
  if (p.unitAmount == null) return null;
  const varies = (p.variants ?? []).some((v) => v.unitAmount !== p.unitAmount);
  return (varies ? "From " : "") + money(p.unitAmount, p.currency) + (p.interval ? ` / ${p.interval}` : "");
}

/** The store's catalog, read live from the payment provider (the system of record). */
export function ProductsView({ version, onChange }: { version: number; onChange: () => void }) {
  const commerce = useCommerce();
  const [query, setQuery] = useState("");
  const [local, setLocal] = useState(0);
  const { data, error } = useFetch<{ stripeConfigured: boolean; live?: boolean; products: (Product & { pageUrl?: string | null })[]; error?: string }>("/api/products", [version, local]);
  const [editing, setEditing] = useState<Product | null | undefined>(undefined); // undefined = closed, null = new
  const [linking, setLinking] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  const refresh = () => {
    setLocal((n) => n + 1);
    onChange();
  };

  async function makeLink(p: Product) {
    setLinking(p.id);
    setRowError(null);
    try {
      const { url } = await api<{ url: string }>(`/api/products/${p.id}/link`, { method: "POST" });
      window.open(url, "_blank", "noopener");
      refresh();
    } catch (err) {
      setRowError({ id: p.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setLinking(null);
    }
  }

  const products = data?.products ?? [];
  // Every typed word has to appear in the name, description or a feature.
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? products.filter((p) => words.every((w) => [p.name, p.description ?? "", ...p.features].join(" ").toLowerCase().includes(w))) : products;

  // Editing happens on its own page, in place of the list.
  if (editing !== undefined) {
    return (
      <ProductForm
        key={editing?.id ?? "new"}
        product={editing}
        onClose={() => setEditing(undefined)}
        onSaved={() => {
          setEditing(undefined);
          refresh();
        }}
      />
    );
  }

  return (
    <>
      <PageHeader
        title="Products"
        actions={
          data?.stripeConfigured && (
            <Button variant="outline" onClick={() => setEditing(null)}>
              <PlusIcon /> Add product
            </Button>
          )
        }
      />

      {(error || data?.error) && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error ?? data?.error}</AlertDescription>
        </Alert>
      )}
      {data && !data.stripeConfigured && <StripeSetup />}
      {data?.stripeConfigured && products.length === 0 && !data.error && (
        <EmptyState title="No products yet">Add one here, or tell the assistant what you sell, e.g. “Add a $25 gift card.”</EmptyState>
      )}

      {products.length > 0 && (
        <TableCard
          search={{ value: query, onChange: setQuery, placeholder: "Search by name, description or feature", label: "Search products" }}
          empty={shown.length === 0 ? { title: "No matches", text: "Try another word, or part of the name." } : null}
        >
          <Table className="table-fixed">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Product</TableHead>
                <TableHead className="w-44">Details</TableHead>
                <TableHead className="w-32 text-right">Price</TableHead>
                <TableHead className="w-32" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((p) => {
                const price = priceLabel(p);
                return (
                  <TableRow key={p.id} className="cursor-pointer" onClick={() => setEditing(p)}>
                    <TableCell className="py-3 pl-4">
                      <div className="flex min-w-0 items-center gap-3">
                        {p.images[0] ? (
                          <PendingImage src={p.images[0]} className="size-11 shrink-0 rounded-md border" />
                        ) : (
                          <div className="grid size-11 shrink-0 place-items-center rounded-md border bg-muted text-muted-foreground">
                            <PackageIcon className="size-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="truncate font-medium">{p.name}</p>
                          {p.description && <p className="truncate text-xs text-muted-foreground">{p.description}</p>}
                          {rowError?.id === p.id && <p className="text-xs text-destructive">{rowError.message}</p>}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <ProductBadges product={p} />
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {price ?? <Badge variant="outline" className="text-amber-700">No price</Badge>}
                    </TableCell>
                    <TableCell className="pr-4 text-right" onClick={(e) => e.stopPropagation()}>
                      <ButtonGroup className="ml-auto">
                        <Button variant="outline" size="sm" onClick={() => setEditing(p)}>
                          Edit
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="icon-sm" aria-label={`More for ${p.name}`}>
                              <MoreHorizontalIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {p.pageUrl && (
                              <DropdownMenuItem asChild>
                                <a href={p.pageUrl} target="_blank" rel="noreferrer">
                                  <GlobeIcon /> {data?.live ? "View on your website" : "View in the preview"}
                                </a>
                              </DropdownMenuItem>
                            )}
                            {p.checkoutUrl ? (
                              <DropdownMenuItem asChild>
                                <a href={p.checkoutUrl} target="_blank" rel="noreferrer">
                                  <ExternalLinkIcon /> Open checkout link
                                </a>
                              </DropdownMenuItem>
                            ) : (
                              price && (
                                <DropdownMenuItem disabled={linking === p.id} onSelect={() => makeLink(p)}>
                                  <LinkIcon /> {linking === p.id ? "Creating…" : "Create checkout link"}
                                </DropdownMenuItem>
                              )
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem asChild>
                              <a href={p.dashboardUrl} target="_blank" rel="noreferrer">
                                <ExternalLinkIcon /> Open in {commerce.label}
                              </a>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </ButtonGroup>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
    </>
  );
}

/** Variants and stock at a glance: "2 variants", "12 in stock", "1 sold out". */
function ProductBadges({ product: p }: { product: Product }) {
  const badges: { label: string; tone?: "warn" }[] = [];
  if (p.variants.length) badges.push({ label: `${p.variants.length} variant${p.variants.length === 1 ? "" : "s"}` });
  if (p.interval) badges.push({ label: "Subscription" });
  if (p.trackInventory) {
    const counts = p.variants.length ? p.variants.map((v) => v.stock) : [p.stock];
    const known = counts.filter((n): n is number => n !== null);
    const out = known.filter((n) => n === 0).length;
    badges.push({ label: known.length ? `${known.reduce((a, b) => a + b, 0)} in stock` : "Stock not counted" });
    if (out) badges.push({ label: p.variants.length ? `${out} sold out` : "Sold out", tone: "warn" });
  }
  if (!badges.length) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {badges.map((b) => (
        <Badge key={b.label} variant={b.tone ? "outline" : "secondary"} className={b.tone ? "text-amber-700" : undefined}>
          {b.label}
        </Badge>
      ))}
    </div>
  );
}
