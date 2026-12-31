import { useState } from "react";
import { CheckIcon, StarIcon, Trash2Icon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { api } from "../../lib/client.ts";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageHeader } from "@/components/layout/PageHeader";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { Section } from "./Menu.tsx";
import { useFetch } from "./useFetch.ts";

interface Review {
  id: string;
  createdAt: string;
  name: string;
  email: string;
  product: string;
  rating: number;
  title: string;
  body: string;
  approval: "Pending" | "Approved" | "Rejected";
}

const TABS = [
  { id: "Pending", label: "Waiting" },
  { id: "Approved", label: "Approved" },
  { id: "Rejected", label: "Rejected" },
] as const;

function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex" aria-label={`${n} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <StarIcon key={i} className={cn("size-4", i <= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")} />
      ))}
    </span>
  );
}

/** Built-in product reviews: approve or reject what shoppers wrote. Approved ones show on the product's page. */
export function ReviewsView({ version, onNavigate, onChange }: { version: number; onNavigate: (s: Section) => void; onChange: () => void }) {
  const [tick, setTick] = useState(0);
  const { data, error } = useFetch<{ enabled: boolean; moderate: boolean; pending: number; reviews: Review[] }>("/api/reviews", [version, tick]);
  const [tab, setTab] = useState<Review["approval"] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Review | null>(null);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return null;
  if (!data.enabled)
    return (
      <>
        <PageHeader title="Reviews" />
        <EmptyState title="Reviews are off" action={<Button variant="outline" onClick={() => onNavigate("settings")}>Turn them on in Settings</Button>}>
          <p>Let shoppers rate and review products. Approved reviews show on each product page with stars, and add star ratings to search results.</p>
        </EmptyState>
      </>
    );

  const current = tab ?? (data.pending ? "Pending" : "Approved");
  const shown = data.reviews.filter((r) => r.approval === current);
  const count = (a: Review["approval"]) => data.reviews.filter((r) => r.approval === a).length;

  async function run(id: string, action: () => Promise<unknown>, done: string) {
    setBusy(id);
    try {
      await action();
      toast.success(done);
      setTick((t) => t + 1);
      onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  const setApproval = (r: Review, approval: Review["approval"]) =>
    run(r.id, () => api(`/api/reviews/${r.id}`, { method: "PATCH", body: JSON.stringify({ approval }) }), approval === "Approved" ? "Approved. It'll be on the product page in a moment." : approval === "Rejected" ? "Rejected. It won't show on your site." : "Moved back to waiting.");

  return (
    <>
      <PageHeader
        title="Reviews"
      />
      <Tabs value={current} onValueChange={(v) => setTab(v as Review["approval"])} className="mb-4">
        <TabsList>
          {TABS.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label} <span className="ml-1 text-muted-foreground tabular-nums">{count(t.id)}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {shown.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {current === "Pending" ? "No reviews waiting. New ones appear here." : current === "Approved" ? "No approved reviews yet." : "No rejected reviews."}
        </p>
      ) : (
        <div className="space-y-3">
          {shown.map((r) => (
            <Card key={r.id} className="py-0">
              <CardContent className="flex flex-col gap-4 py-5 @[700px]:flex-row @[700px]:items-start @[700px]:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Stars n={r.rating} />
                    <span className="text-sm text-muted-foreground">{r.product}</span>
                  </div>
                  {r.title && <p className="font-medium">{r.title}</p>}
                  <p className="text-sm whitespace-pre-line">{r.body}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.name} · {r.email} · {new Date(r.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <ButtonGroup>
                    {r.approval !== "Approved" && (
                      <Button variant="outline" size="sm" disabled={busy === r.id} onClick={() => setApproval(r, "Approved")}>
                        <CheckIcon /> Approve
                      </Button>
                    )}
                    {r.approval !== "Rejected" && (
                      <Button variant="outline" size="sm" disabled={busy === r.id} onClick={() => setApproval(r, "Rejected")}>
                        <XIcon /> Reject
                      </Button>
                    )}
                  </ButtonGroup>
                  <Button variant="outline" size="icon-sm" disabled={busy === r.id} onClick={() => setRemoving(r)} aria-label="Delete review" title="Delete">
                    <Trash2Icon />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this review?</AlertDialogTitle>
            <AlertDialogDescription>It's gone for good. To just hide it from your site, reject it instead.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && void run(removing.id, () => api(`/api/reviews/${removing.id}`, { method: "DELETE" }), "Deleted.")}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
