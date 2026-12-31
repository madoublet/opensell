import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bundle, SRC_DIR } from "../common.ts";

describe("Cloudflare Worker bundle", () => {
  it("builds for the Workers runtime with the site's settings baked in", async () => {
    const out = join(await mkdtemp(join(tmpdir(), "os-cf-")), "worker.js");
    await bundle({ entry: join(SRC_DIR, "cloudflare", "worker.ts"), outfile: out, options: { turnstile: true, assistant: null, shipTo: ["NZ", "AU"] }, platform: "neutral" });
    const code = await readFile(out, "utf8");
    expect(code).toContain('["NZ","AU"]');
    expect(code).toContain("opensell_submissions");
    expect(code).not.toMatch(/tailwindcss|node:fs|@aws-sdk/);
  });
});
