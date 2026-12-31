import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * The OpenRouter key for the storefront's shopping assistant. The merchant can give it its own
 * key (best: one with a credit limit, made just for the store); otherwise it uses Open Sell's
 * OPENROUTER_API_KEY. Kept in <site>/.opensell/assistant.json (0600, never committed) and given
 * to the Worker as the OPENROUTER_API_KEY secret when publishing.
 */
export class AssistantKey {
  private file: string;
  private env: Record<string, string | undefined>;

  constructor(siteDir: string, env: Record<string, string | undefined>) {
    this.file = join(siteDir, ".opensell", "assistant.json");
    this.env = env;
  }

  async own(): Promise<string | null> {
    if (!existsSync(this.file)) return null;
    try {
      return (JSON.parse(await readFile(this.file, "utf8")) as { key?: string }).key ?? null;
    } catch {
      return null;
    }
  }

  async save(key: string | null) {
    if (!key) return rm(this.file, { force: true });
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify({ key }) + "\n", { mode: 0o600 });
    await chmod(this.file, 0o600);
  }

  /** The key the assistant uses, and where it came from. */
  async current(): Promise<{ key: string; source: "own" | "app" } | null> {
    const own = await this.own();
    if (own) return { key: own, source: "own" };
    const app = this.env.OPENROUTER_API_KEY ?? this.env.OPENROUTER_KEY;
    return app ? { key: app, source: "app" } : null;
  }
}

/** Checks a key with OpenRouter and returns its spending limit and use so far (US dollars). */
export async function checkKey(key: string): Promise<{ label: string | null; limit: number | null; usage: number | null }> {
  const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${key}` } });
  if (res.status === 401 || res.status === 403) throw new Error("OpenRouter didn't accept that key");
  if (!res.ok) throw new Error(`Couldn't check the key with OpenRouter (${res.status})`);
  const { data } = (await res.json()) as { data?: { label?: string; limit?: number | null; usage?: number } };
  return { label: data?.label ?? null, limit: data?.limit ?? null, usage: data?.usage ?? null };
}
