import { useEffect, useMemo, useRef, useState } from "react";
import { useCommerce } from "../CommerceContext.tsx";
import { PendingImage } from "../PendingImage.tsx";
import type { Product, ProductOption } from "@opensell/data";
import { ArchiveIcon, SaveIcon, ChevronLeftIcon, ChevronRightIcon, ImagePlusIcon, PlusIcon, XIcon } from "lucide-react";
import { api, REQUEST_HEADER } from "../../lib/client.ts";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

// Stripe's limits (same as MAX_PRODUCT_IMAGES / MAX_PRODUCT_FEATURES in @opensell/data, which is
// server code: browser components may only import its types).
const MAX_PRODUCT_IMAGES = 8;
const MAX_PRODUCT_FEATURES = 15;

/** A variant row in the editor: one combination of option values, its price and whether it's sold. */
interface VariantDraft {
  key: string;
  options: Record<string, string>;
  price: string; // in major units, as typed
  image: string | null;
  sell: boolean;
  stock: string; // units on hand, as typed ("" = not counted yet)
}

const keyOf = (options: ProductOption[], choice: Record<string, string>) =>
  options.map((o) => choice[o.name] ?? "").join(" / ");

function combinations(options: ProductOption[]): Record<string, string>[] {
  return options.reduce<Record<string, string>[]>(
    (acc, o) =>
      acc.flatMap((c) => o.values.map((v) => ({ ...c, [o.name]: v }))),
    [{}],
  );
}

const toMajor = (minor: number | null | undefined) =>
  minor == null ? "" : (minor / 100).toFixed(2);
const toMinor = (major: string) => Math.round(Number(major) * 100);

/**
 * Add/edit page for a product in the payment provider (shown in place of the product list): photos, price and billing, features, shipping and
 * variants (options like Size and Color; each sold combination is its own Stripe price).
 * `product` null means a new product.
 */
export function ProductForm(props: {
  product: Product | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { product } = props;
  const commerce = useCommerce();
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(product?.name ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(toMajor(product?.unitAmount));
  const [billing, setBilling] = useState<string>(
    product?.interval ?? "one_time",
  );
  const [images, setImages] = useState<string[]>(product?.images ?? []);
  const [features, setFeatures] = useState<string[]>(product?.features ?? []);
  const [shippable, setShippable] = useState<boolean>(
    product?.shippable ?? true,
  );
  const [trackInventory, setTrackInventory] = useState<boolean>(
    product?.trackInventory ?? false,
  );
  const [stock, setStock] = useState(
    product?.stock != null ? String(product.stock) : "",
  );
  const [options, setOptions] = useState<{ name: string; values: string }[]>(
    product?.options.map((o) => ({
      name: o.name,
      values: o.values.join(", "),
    })) ?? [],
  );
  // Prices and photos people set per variant survive edits to the options.
  const [variantEdits, setVariantEdits] = useState<
    Record<string, Partial<VariantDraft>>
  >(() =>
    Object.fromEntries(
      (product?.variants ?? []).map((v) => [
        keyOf(product!.options, v.options),
        {
          price: toMajor(v.unitAmount),
          image: v.image,
          sell: true,
          stock: v.stock != null ? String(v.stock) : "",
        },
      ]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);

  useEffect(() => {
    document.querySelector(".view")?.scrollTo({ top: 0 });
  }, []);

  const parsedOptions: ProductOption[] = useMemo(
    () =>
      options
        .map((o) => ({
          name: o.name.trim(),
          values: [
            ...new Set(
              o.values
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean),
            ),
          ],
        }))
        .filter((o) => o.name && o.values.length),
    [options],
  );
  const hasOptions = options.length > 0;
  const variants: VariantDraft[] = useMemo(() => {
    if (!parsedOptions.length) return [];
    const isNewCombination = (key: string) =>
      product !== null && product.options.length > 0 && !(key in variantEdits);
    return combinations(parsedOptions).map((choice) => {
      const key = keyOf(parsedOptions, choice);
      const edit = variantEdits[key] ?? {};
      // On an existing product, combinations it didn't sell before start switched off.
      return {
        key,
        options: choice,
        price: edit.price ?? price,
        image: edit.image ?? null,
        sell: edit.sell ?? !isNewCombination(key),
        stock: edit.stock ?? "",
      };
    });
  }, [parsedOptions, variantEdits, price, product]);
  const setVariant = (key: string, patch: Partial<VariantDraft>) =>
    setVariantEdits((all) => ({ ...all, [key]: { ...all[key], ...patch } }));

  async function upload(files: FileList) {
    const room = MAX_PRODUCT_IMAGES - images.length;
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > room)
      setNotice(`Up to ${MAX_PRODUCT_IMAGES} photos per product`);
    setUploading((n) => n + list.length);
    for (const file of list) {
      try {
        const form = new FormData();
        form.set("file", file);
        const res = await fetch("/api/products/images", {
        headers: REQUEST_HEADER,
          method: "POST",
          body: form,
        });
        const body = (await res.json()) as {
          url?: string;
          warning?: string;
          error?: string;
        };
        if (!res.ok || !body.url)
          throw new Error(body.error ?? "Upload failed");
        setImages((all) => [...all, body.url!].slice(0, MAX_PRODUCT_IMAGES));
        if (body.warning) setNotice(body.warning);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  const move = (i: number, by: number) =>
    setImages((all) => {
      const next = [...all];
      const j = i + by;
      if (j < 0 || j >= next.length) return all;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  async function submit(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await api(product ? `/api/products/${product.id}` : "/api/products", {
        method: product ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      props.onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  function save(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (hasOptions && parsedOptions.length !== options.length)
      return setError(
        "Give every option a name and at least one value, or remove it",
      );
    const sold = variants.filter((v) => v.sell);
    if (hasOptions && sold.length === 0)
      return setError("Switch on at least one variant to sell");
    if (sold.some((v) => !(Number(v.price) >= 0) || v.price === ""))
      return setError("Give every variant you sell a price");
    const unitAmount = price === "" ? undefined : toMinor(price);
    const interval = billing === "one_time" ? null : billing;
    const cleanFeatures = features.map((f) => f.trim()).filter(Boolean);
    const stockOf = (raw: string) =>
      trackInventory && raw.trim() !== ""
        ? Math.max(0, Math.floor(Number(raw)))
        : null;
    const variantBody = sold.map((v) => ({
      options: v.options,
      unitAmount: toMinor(v.price),
      image: v.image,
      stock: stockOf(v.stock),
    }));

    if (!product) {
      return submit({
        name,
        description,
        unitAmount:
          unitAmount ?? (sold[0] ? toMinor(sold[0].price) : undefined),
        interval: interval ?? undefined,
        images,
        features: cleanFeatures,
        shippable,
        trackInventory,
        ...(hasOptions
          ? { options: parsedOptions, variants: variantBody }
          : { stock: stockOf(stock) }),
      });
    }
    // Only send what changed; new prices create new Stripe prices.
    const body: Record<string, unknown> = {};
    if (name !== product.name) body.name = name;
    if (description !== (product.description ?? ""))
      body.description = description;
    if (interval !== (product.interval ?? null)) body.interval = interval;
    if (JSON.stringify(images) !== JSON.stringify(product.images))
      body.images = images;
    if (JSON.stringify(cleanFeatures) !== JSON.stringify(product.features))
      body.features = cleanFeatures;
    if (shippable !== (product.shippable ?? true)) body.shippable = shippable;
    if (trackInventory !== product.trackInventory)
      body.trackInventory = trackInventory;
    if (
      !hasOptions &&
      stockOf(stock) !== (product.trackInventory ? product.stock : null)
    )
      body.stock = stockOf(stock);
    const before = JSON.stringify({
      options: product.options,
      variants: product.variants.map((v) => ({
        options: v.options,
        unitAmount: v.unitAmount,
        image: v.image,
        stock: product.trackInventory ? v.stock : null,
      })),
    });
    const after = JSON.stringify({
      options: hasOptions ? parsedOptions : [],
      variants: hasOptions ? variantBody : [],
    });
    if (before !== after && (hasOptions || product.options.length)) {
      body.options = hasOptions ? parsedOptions : [];
      body.variants = hasOptions ? variantBody : [];
      if (!hasOptions && unitAmount !== undefined) body.unitAmount = unitAmount;
    } else if (
      !hasOptions &&
      unitAmount !== undefined &&
      unitAmount !== product.unitAmount
    ) {
      body.unitAmount = unitAmount;
    }
    if (Object.keys(body).length === 0) return props.onSaved();
    return submit(body);
  }

  function archive() {
    if (
      product &&
      confirm(
        `Archive ${product.name}? It will no longer be for sale, but past orders are kept.`,
      )
    )
      void submit({ active: false });
  }

  const currency = (product?.currency ?? "usd").toUpperCase();
  return (
    <form onSubmit={save} className="pb-8 [&>*:not(header)]:max-w-3xl">
      <PageHeader
        back={{ label: "Products", onClick: props.onClose }}
        title={product ? product.name || "Edit product" : "New product"}
        actions={
          <>
            {product && (
              <Button type="button" variant="outline" onClick={archive} disabled={busy}>
                <ArchiveIcon /> Archive
              </Button>
            )}
            <Button type="submit" variant="outline" disabled={busy || uploading > 0}>
              <SaveIcon /> {busy ? "Saving…" : product ? "Save" : "Add product"}
            </Button>
          </>
        }
      />

      <div className="space-y-4">
        <FormCard title="Details">
          <div className="space-y-2">
            <Label htmlFor="product-name">Name</Label>
            <Input id="product-name" required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="product-description">Description</Label>
            <Textarea id="product-description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </FormCard>

        <FormCard title="Photos" description={`${images.length} of ${MAX_PRODUCT_IMAGES} · the first is the main photo. Or ask the assistant to generate product photos.`}>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3">
            {images.map((src, i) => (
              <figure key={src} className="group relative m-0 aspect-square overflow-hidden rounded-lg border bg-muted">
                <PendingImage src={src} className="size-full" />
                {i === 0 && <Badge className="absolute top-1.5 left-1.5">Main</Badge>}
                <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1 bg-gradient-to-t from-black/50 to-transparent p-1.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                  <Button type="button" variant="secondary" size="icon" className="size-7 rounded-full" aria-label="Move earlier" disabled={i === 0} onClick={() => move(i, -1)}>
                    <ChevronLeftIcon />
                  </Button>
                  <Button type="button" variant="secondary" size="icon" className="size-7 rounded-full" aria-label="Remove photo" onClick={() => setImages((all) => all.filter((x) => x !== src))}>
                    <XIcon />
                  </Button>
                  <Button type="button" variant="secondary" size="icon" className="size-7 rounded-full" aria-label="Move later" disabled={i === images.length - 1} onClick={() => move(i, 1)}>
                    <ChevronRightIcon />
                  </Button>
                </div>
              </figure>
            ))}
            {images.length < MAX_PRODUCT_IMAGES && (
              <button
                type="button"
                className="flex aspect-square flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50"
                onClick={() => fileInput.current?.click()}
                disabled={uploading > 0}
              >
                <ImagePlusIcon className="size-5" />
                {uploading ? "Uploading…" : "Add photos"}
              </button>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void upload(e.target.files);
              e.target.value = "";
            }}
          />
        </FormCard>

        <FormCard title="Pricing" description={product?.checkoutUrl ? "Existing checkout links keep the old price. Create a new link after changing it." : undefined}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="product-price">
                {hasOptions ? "Default price" : "Price"} ({currency}){billing !== "one_time" ? ` per ${billing}` : ""}
              </Label>
              <Input
                id="product-price"
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                required={!product && !hasOptions}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="product-billing">Billing</Label>
              <Select value={billing} onValueChange={setBilling}>
                <SelectTrigger id="product-billing" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="one_time">One-time payment</SelectItem>
                  {/* Square's checkout can't take subscriptions; a product that already is one keeps its choice visible. */}
                  {(commerce.capabilities.subscriptions || billing === "week") && <SelectItem value="week">Subscription, weekly</SelectItem>}
                  {(commerce.capabilities.subscriptions || billing === "month") && <SelectItem value="month">Subscription, monthly</SelectItem>}
                  {(commerce.capabilities.subscriptions || billing === "year") && <SelectItem value="year">Subscription, yearly</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          </div>
        </FormCard>

        <FormCard
          title="Variants"
          description={
            commerce.name === "square"
              ? "Options like size or colour. Each variant you sell is a variation of the item in Square, named by its choices (e.g. 10 / White)."
              : commerce.name === "shopify"
                ? "Options like size or colour. Each variant you sell is a variant of the product in Shopify, with its own price and stock."
                : "Options like size or colour. Each variant you sell becomes its own price in Stripe; changing a variant's price creates a new one and keeps the old for past orders."
          }
        >
          {hasOptions ? (
            <>
              <div className="space-y-2">
                {options.map((o, i) => (
                  <div key={i} className="grid grid-cols-[150px_minmax(0,1fr)_auto] items-center gap-2">
                    <Input
                      aria-label="Option name"
                      placeholder="Option, e.g. Size"
                      value={o.name}
                      onChange={(e) => setOptions((all) => all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    />
                    <Input
                      aria-label={`${o.name || "Option"} values`}
                      placeholder="Values, separated by commas, e.g. 9, 9.5, 10"
                      value={o.values}
                      onChange={(e) => setOptions((all) => all.map((x, j) => (j === i ? { ...x, values: e.target.value } : x)))}
                    />
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove option" onClick={() => setOptions((all) => all.filter((_, j) => j !== i))}>
                      <XIcon />
                    </Button>
                  </div>
                ))}
              </div>
              {options.length < 3 && (
                <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setOptions((all) => [...all, { name: all.length === 1 ? "Color" : "", values: "" }])}>
                  <PlusIcon /> Add another option
                </Button>
              )}
              {variants.length > 0 && (
                <div className="overflow-hidden rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="w-14 pl-4">Sell</TableHead>
                        <TableHead>Variant</TableHead>
                        <TableHead className="w-32 text-right">Price</TableHead>
                        {trackInventory && <TableHead className="w-24 text-right">Stock</TableHead>}
                        {images.length > 0 && <TableHead className="w-36">Photo</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {variants.map((v) => (
                        <TableRow key={v.key} className={cn(!v.sell && "text-muted-foreground")}>
                          <TableCell className="pl-4">
                            <Checkbox aria-label={`Sell ${v.key}`} checked={v.sell} onCheckedChange={(c) => setVariant(v.key, { sell: c === true })} />
                          </TableCell>
                          <TableCell className="font-medium">{v.key}</TableCell>
                          <TableCell className="text-right">
                            <Input
                              className="ml-auto h-8 w-28 text-right"
                              type="number"
                              step="0.01"
                              min="0"
                              inputMode="decimal"
                              aria-label={`${v.key} price`}
                              value={v.price}
                              onChange={(e) => setVariant(v.key, { price: e.target.value })}
                            />
                          </TableCell>
                          {trackInventory && (
                            <TableCell className="text-right">
                              <Input
                                className="ml-auto h-8 w-20 text-right"
                                type="number"
                                step="1"
                                min="0"
                                inputMode="numeric"
                                placeholder="—"
                                aria-label={`${v.key} stock`}
                                value={v.stock}
                                onChange={(e) => setVariant(v.key, { stock: e.target.value })}
                              />
                            </TableCell>
                          )}
                          {images.length > 0 && (
                            <TableCell>
                              <Select value={v.image ?? "main"} onValueChange={(val) => setVariant(v.key, { image: val === "main" ? null : val })}>
                                <SelectTrigger size="sm" className="w-32" aria-label={`${v.key} photo`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="main">Main photo</SelectItem>
                                  {images.map((src, i) => (
                                    <SelectItem key={src} value={src}>
                                      Photo {i + 1}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          ) : (
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setOptions([{ name: "Size", values: "" }])}>
              <PlusIcon /> Add options like size or colour
            </Button>
          )}
        </FormCard>

        <FormCard
          title="Features"
          description={
            commerce.capabilities.featureChars
              ? `Short selling points shown on the product page. ${commerce.label} keeps them in one field of ${commerce.capabilities.featureChars} characters (${features.join("\n").length} used).`
              : "Short selling points shown on the product page."
          }
        >
          {features.map((f, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                aria-label={`Feature ${i + 1}`}
                maxLength={80}
                placeholder="e.g. Recycled rubber sole"
                value={f}
                onChange={(e) => setFeatures((all) => all.map((x, j) => (j === i ? e.target.value : x)))}
              />
              <Button type="button" variant="ghost" size="icon" aria-label="Remove feature" onClick={() => setFeatures((all) => all.filter((_, j) => j !== i))}>
                <XIcon />
              </Button>
            </div>
          ))}
          {features.length < MAX_PRODUCT_FEATURES && (
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setFeatures((all) => [...all, ""])}>
              <PlusIcon /> Add a feature
            </Button>
          )}
        </FormCard>

        <FormCard title="Inventory and shipping">
          <div className="flex items-center justify-between gap-6">
            <div className="space-y-1">
              <Label htmlFor="product-track">Track inventory</Label>
              <p className="text-xs text-muted-foreground">
                Stock is kept in {commerce.label}{hasOptions ? " for each variant (the Stock column above)" : ""}. Orders reduce it automatically, and your site won't sell more than you have.
              </p>
            </div>
            <Switch id="product-track" checked={trackInventory} onCheckedChange={setTrackInventory} />
          </div>
          {trackInventory && !hasOptions && (
            <div className="max-w-40 space-y-2">
              <Label htmlFor="product-stock">In stock</Label>
              <Input id="product-stock" type="number" step="1" min="0" inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} />
            </div>
          )}
          <Separator />
          <div className="flex items-center justify-between gap-6">
            <div className="space-y-1">
              <Label htmlFor="product-ships">Physical product</Label>
              <p className="text-xs text-muted-foreground">It ships to the customer.</p>
            </div>
            <Switch id="product-ships" checked={shippable} onCheckedChange={setShippable} />
          </div>
        </FormCard>

        {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    </form>
  );
}

function FormCard(props: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>{props.title}</CardTitle>
        {props.description && <CardDescription>{props.description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{props.children}</CardContent>
    </Card>
  );
}
