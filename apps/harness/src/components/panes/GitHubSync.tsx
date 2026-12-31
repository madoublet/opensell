import { useEffect, useState } from "react";
import { DownloadIcon, GitBranchIcon, UploadIcon } from "lucide-react";
import { api } from "../../lib/client.ts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Status {
  connected: boolean;
  remote: string | null;
  branch: string;
  lastPushAt: string | null;
  lastPullAt: string | null;
  localChanges: string[];
  remoteChanges: number;
  error: string | null;
  canCreate?: boolean;
  githubUser?: string | null;
}

interface PullResult {
  site: boolean;
  customApps: string[];
  forms: string[];
  config: string[];
  publish: boolean;
  appsToReinstall: { id: string; name: string; manifestUrl: string }[];
}

const ago = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never");

function describePull(r: PullResult): string {
  const parts = [
    r.site && "the website",
    r.customApps.length && `custom data (${r.customApps.join(", ")})`,
    r.forms.length && `${r.forms.length} form${r.forms.length === 1 ? "" : "s"}`,
    r.config.length && "shared settings",
    r.publish && "where the site publishes",
  ].filter(Boolean);
  return parts.length ? `Pulled ${parts.join(", ")}.` : "Already up to date.";
}

/**
 * Settings → GitHub: keeps the website and non-secret settings in a GitHub repository, so the
 * store can be picked up on another computer. Uses this computer's git and GitHub sign-in.
 */
export function GitHubSync({ storeName, onPulled }: { storeName: string; onPulled: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [remote, setRemote] = useState("");
  const [name, setName] = useState(() => `${storeName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "my"}-store`.replace(/-store-store$/, "-store"));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [reinstall, setReinstall] = useState<PullResult["appsToReinstall"]>([]);
  const [confirm, setConfirm] = useState<"pull" | "force" | null>(null);

  const load = () =>
    api<Status>("/api/github")
      .then(setStatus)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => void load(), []);

  async function act(label: string, body: object, after?: (r: Status & { result?: PullResult | null; pushed?: boolean }) => void) {
    setBusy(label);
    setError(null);
    setNote(null);
    try {
      const r = await api<Status & { result?: PullResult | null; pushed?: boolean }>("/api/github", { method: "POST", body: JSON.stringify(body) });
      setStatus((s) => ({ ...r, canCreate: s?.canCreate, githubUser: s?.githubUser }));
      after?.(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const push = (force = false) =>
    act("push", { action: "push", message, force }, (r) => {
      setMessage("");
      setNote(r.pushed ? "Pushed to GitHub." : "Nothing new to push.");
    });
  const pull = () =>
    act("pull", { action: "pull" }, (r) => {
      if (r.result) {
        setNote(describePull(r.result));
        setReinstall(r.result.appsToReinstall);
      } else setNote("The repository is empty: push from the computer that has the store.");
      onPulled();
    });

  if (!status) return <p className="text-sm text-muted-foreground">{error ?? "Checking…"}</p>;

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-5">
        <CardTitle className="flex items-center gap-2">
          <GitBranchIcon className="size-4" /> GitHub
        </CardTitle>
        <CardDescription>
          Keep your website and settings in a GitHub repository, so you or someone else can pick the store up on another computer. Secrets (API keys, publish secrets) and customer records never leave
          this computer.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 py-5">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {note && (
          <Alert>
            <AlertDescription>{note}</AlertDescription>
          </Alert>
        )}
        {reinstall.length > 0 && (
          <Alert>
            <AlertDescription>
              Apps installed on the other computer need installing here too (Apps → Add app):
              <ul className="mt-1 list-disc pl-5">
                {reinstall.map((a) => (
                  <li key={a.id}>
                    {a.name}: <span className="font-mono text-xs break-all">{a.manifestUrl}</span>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {!status.connected ? (
          <div className="space-y-5">
            {status.canCreate && (
              <div className="space-y-2">
                <Label htmlFor="gh-name">Create a private repository{status.githubUser ? ` on ${status.githubUser}'s account` : ""}</Label>
                <div className="flex gap-2">
                  <Input id="gh-name" className="max-w-64" value={name} onChange={(e) => setName(e.target.value)} />
                  <Button variant="outline" disabled={busy !== null || !name.trim()} onClick={() => act("create", { action: "create", name: name.trim() })}>
                    {busy === "create" ? "Creating…" : "Create and connect"}
                  </Button>
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="gh-remote">{status.canCreate ? "Or connect an existing repository" : "Repository"}</Label>
              <div className="flex gap-2">
                <Input id="gh-remote" value={remote} onChange={(e) => setRemote(e.target.value)} placeholder="https://github.com/you/your-store" />
                <Button variant="outline" disabled={busy !== null || !remote.trim()} onClick={() => act("connect", { action: "connect", remote: remote.trim() })}>
                  {busy === "connect" ? "Connecting…" : "Connect"}
                </Button>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Use a private repository. This computer must already be signed in to GitHub: install the GitHub CLI and run <code className="font-mono">gh auth login</code>, or add an SSH key.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 text-sm">
                <p className="truncate font-mono text-xs">{status.remote}</p>
                <p className="text-muted-foreground">
                  Branch {status.branch} · last pushed {ago(status.lastPushAt)} · last pulled {ago(status.lastPullAt)}
                </p>
              </div>
              <div className="flex gap-1.5">
                {status.localChanges.length > 0 && <Badge variant="secondary">{status.localChanges.length} changes to push</Badge>}
                {status.remoteChanges > 0 && (
                  <Badge variant="outline" className="text-amber-700">
                    {status.remoteChanges} update{status.remoteChanges === 1 ? "" : "s"} on GitHub
                  </Badge>
                )}
                {status.localChanges.length === 0 && status.remoteChanges === 0 && !status.error && <Badge variant="outline">Up to date</Badge>}
              </div>
            </div>
            {status.error && <p className="text-sm text-destructive">{status.error}</p>}
            <div className="space-y-2">
              <Label htmlFor="gh-message">What changed (optional)</Label>
              <Input id="gh-message" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="New summer collection pages" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ButtonGroup>
                <Button variant="outline" disabled={busy !== null} onClick={() => (status.remoteChanges > 0 ? setConfirm("force") : push())}>
                  <UploadIcon /> {busy === "push" ? "Pushing…" : "Push"}
                </Button>
                <Button variant="outline" disabled={busy !== null} onClick={() => (status.localChanges.length > 0 ? setConfirm("pull") : pull())}>
                  <DownloadIcon /> {busy === "pull" ? "Pulling…" : "Pull"}
                </Button>
              </ButtonGroup>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                onClick={async () => {
                  await api("/api/github", { method: "DELETE" });
                  await load();
                }}
              >
                Disconnect
              </Button>
            </div>
            {status.localChanges.length > 0 && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">Changed files</summary>
                <ul className="mt-1 max-h-40 overflow-y-auto font-mono">
                  {status.localChanges.slice(0, 200).map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </CardContent>

      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "pull" ? "Replace your changes with GitHub's?" : "Replace GitHub's version with yours?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "pull"
                ? "This computer has changes that aren't on GitHub. Pulling replaces the website with GitHub's version. You can undo it in History. Custom data and forms are only added to, never removed."
                : "Someone pushed changes from another computer that you haven't pulled. Pushing now puts your version on top. Theirs stays in the repository's history, but the store will use yours."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const c = confirm;
                setConfirm(null);
                if (c === "pull") void pull();
                else void push(true);
              }}
            >
              {confirm === "pull" ? "Pull" : "Push anyway"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
