import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe as group, expect, it } from "vitest";
import { describe, readiness, validate, writeEnv } from "./env-settings.ts";

group("Open Sell's settings in .env", () => {
  it("edits lines in place, keeps comments, adds new ones and removes cleared ones", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "os-env-")), ".env");
    await writeFile(file, "# Stripe\nSTRIPE_SECRET_KEY=\n\n# AI\nAI_PROVIDER=anthropic\nANTHROPIC_API_KEY=sk-ant-old\nOPENSELL_DB=./opensell.db\n");
    const env: Record<string, string | undefined> = { ANTHROPIC_API_KEY: "sk-ant-old" };
    await writeEnv(file, { STRIPE_SECRET_KEY: "sk_test_abc123", AI_PROVIDER: "openrouter", ANTHROPIC_API_KEY: null, OPENROUTER_API_KEY: "sk-or-v1-xyz", STORE_TIMEZONE: "Pacific/Auckland" }, env);
    expect(await readFile(file, "utf8")).toBe(
      "# Stripe\nSTRIPE_SECRET_KEY=sk_test_abc123\n\n# AI\nAI_PROVIDER=openrouter\nOPENSELL_DB=./opensell.db\n\n# Set in Open Sell's settings\nOPENROUTER_API_KEY=sk-or-v1-xyz\nSTORE_TIMEZONE=Pacific/Auckland\n",
    );
    expect(env).toEqual({ STRIPE_SECRET_KEY: "sk_test_abc123", AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "sk-or-v1-xyz", STORE_TIMEZONE: "Pacific/Auckland" });
    expect((await stat(file)).mode & 0o777).toBe(0o600);

    // Values with spaces or quotes are quoted so .env parsers read them back exactly.
    await writeEnv(file, { OPENSELL_WORKER_NAME: 'a "b" c' }, env);
    expect(await readFile(file, "utf8")).toContain(`OPENSELL_WORKER_NAME='a "b" c'`);
    const back: Record<string, string | undefined> = {};
    const { parseEnv } = await import("node:util");
    Object.assign(back, parseEnv(await readFile(file, "utf8")));
    expect(back.OPENSELL_WORKER_NAME).toBe('a "b" c');
  });

  it("checks values and never shows secrets", () => {
    expect(validate({ STRIPE_SECRET_KEY: "pk_test_nope" })[0]).toMatch(/sk_test_/);
    expect(validate({ AI_PROVIDER: "gpt" })[0]).toMatch(/options/);
    expect(validate({ OPENSELL_DB: "/tmp/x" })[0]).toMatch(/can't be set here/);
    expect(validate({ ANTHROPIC_API_KEY: "sk-ant-1\nEVIL=1" })[0]).toMatch(/one line/);
    expect(validate({ STRIPE_SECRET_KEY: "sk_live_abc", CLOUDFLARE_ACCOUNT_ID: "0".repeat(32), AWS_REGION: "eu-west-2", STRIPE_WEBHOOK_SECRET: undefined as never }).length).toBe(1);

    const shown = describe({ STRIPE_SECRET_KEY: "sk_test_1234567890abcd", STORE_TIMEZONE: "Europe/London" });
    expect(shown.find((s) => s.key === "STRIPE_SECRET_KEY")).toMatchObject({ set: true, value: "", hint: "…abcd" });
    expect(shown.find((s) => s.key === "STORE_TIMEZONE")).toMatchObject({ value: "Europe/London" });
    expect(JSON.stringify(shown)).not.toContain("sk_test_1234567890abcd");
    expect(shown.map((s) => s.key)).toEqual(expect.arrayContaining(["CLOUDFLARE_API_TOKEN", "AWS_ACCESS_KEY_ID"])); // from the deploy targets

    expect(readiness({})).toEqual({ ai: false, stripe: false, hosting: false });
    expect(readiness({ AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "sk-or-1", AWS_PROFILE: "x" })).toEqual({ ai: true, stripe: false, hosting: true });
  });
});
