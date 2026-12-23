// Added by StoreRig: server-only link from this site to the StoreRig harness that manages it.
// StoreRig writes .storerig/harness.json ({ url, secret }) into the site; requests carry the
// secret so StoreRig can tell them apart from the public. Never import this from client code.
import { readFileSync } from "node:fs";
import { join } from "node:path";

function bridge(): { url: string; secret: string } | null {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), ".storerig/harness.json"), "utf8"));
  } catch {
    return null;
  }
}

export async function callHarness<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const b = bridge();
  if (!b) throw new Error("This site isn't connected to StoreRig");
  const res = await fetch(`${b.url.replace(/\/+$/, "")}/api/site-hooks${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", "x-storerig-secret": b.secret },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(8000),
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `StoreRig request failed (${res.status})`);
  return body;
}

export interface PublicForm {
  id: string;
  submitLabel: string;
  successMessage: string;
  fields: { slug: string; label: string; type: string; widget?: string; options?: string[]; required?: boolean }[];
}
