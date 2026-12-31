import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AppsRepo, FormsRepo, migrate, openSqlite } from "@opensell/data";
import { SiteStore } from "@opensell/site";
import { GitSync, validRemote } from "./git-sync.ts";
import { History } from "./history.ts";
import type { PublishTarget } from "./publish.ts";

/** One computer running Open Sell: its own site folder, database and publish settings. */
async function computer(name: string, target: PublishTarget | null) {
  const root = await mkdtemp(join(tmpdir(), `os-sync-${name}-`));
  await writeFile(join(root, ".env"), "STRIPE_SECRET_KEY=sk_test_secret_do_not_sync\n");
  const site = new SiteStore(join(root, "sites", "store"));
  await site.ensure({ title: `Store ${name}` });
  const db = openSqlite(":memory:");
  await migrate(db);
  const apps = new AppsRepo(db);
  const forms = new FormsRepo(db, apps);
  let saved = target;
  const publisher = { target: async () => saved, saveTarget: async (t: PublishTarget) => void (saved = t) };
  const sync = new GitSync({
    root,
    site,
    apps,
    forms,
    publisher: publisher as never,
    history: new History({ db, store: site }),
    installedApps: async () => (name === "a" ? [{ id: "com.example.reviews", name: "Example Reviews", manifestUrl: "https://example.com/manifest.json" }] : []),
    onPulled: () => {},
    allowFileRemote: true,
  });
  return { root, site, apps, forms, sync, target: () => saved };
}

describe("GitHub sync", () => {
  it("moves the website and non-secret settings between computers, and never the secrets", async () => {
    const remote = await mkdtemp(join(tmpdir(), "os-sync-remote-"));
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);

    const a = await computer("a", { provider: "cloudflare", name: "sole-store", resources: { d1: { name: "sole-store", id: "d1-uuid" } }, secret: "a".repeat(64), stripeWebhookSecret: "whsec_secret", url: "https://sole-store.example.workers.dev", secretsSet: true });
    await a.site.saveSite({ ...(await a.site.getSite()), title: "Sole Rotation", theme: "retro" });
    await a.site.savePage({ slug: "about", title: "About", description: "", sections: [{ id: "t", type: "text", body: "We love shoes.", align: "left" }] });
    await a.site.addMedia(new Uint8Array([1, 2, 3]), "logo.png");
    await a.apps.create({ slug: "registrations", label: "Registrations", labelSingular: "Registration", fields: [{ slug: "email", label: "Email", type: "string", widget: "email" }], view: { type: "table", columns: ["email"] } });
    await a.forms.save({ id: "drop-signup", app: "registrations", fields: ["email"] });
    await a.apps.createRecord("registrations", { email: "private@example.com" });
    await mkdir(join(a.site.dir, ".opensell"), { recursive: true });
    await writeFile(join(a.site.dir, ".opensell", "assistant.json"), '{"key":"sk-or-secret"}');
    process.env.IMAGE_MODEL = "google/test-image";

    await a.sync.connect(remote);
    const first = await a.sync.status();
    expect(first.error).toBeNull();
    expect(first.localChanges.length).toBeGreaterThan(0);
    expect((await a.sync.push({ message: "First sync" })).pushed).toBe(true);
    expect(await a.sync.status()).toMatchObject({ localChanges: [], remoteChanges: 0 });

    // Nothing secret, and no customer records, reached the repository.
    const files = execFileSync("git", ["--git-dir", remote, "ls-tree", "-r", "--name-only", "main"]).toString();
    expect(files).toContain("site/site.json");
    expect(files).toContain("site/pages/about.json");
    expect(files).toMatch(/site\/media\/logo-.*\.png/);
    expect(files).not.toContain(".opensell");
    const everything = execFileSync("git", ["--git-dir", remote, "grep", "-I", "-e", ".", "main"]).toString();
    for (const secret of ["a".repeat(64), "whsec_secret", "sk-or-secret", "sk_test_secret_do_not_sync", "private@example.com"]) expect(everything).not.toContain(secret);
    delete process.env.IMAGE_MODEL;

    // Another computer pulls it all in.
    const b = await computer("b", null);
    await b.sync.connect(remote);
    expect((await b.sync.status()).remoteChanges).toBe(1);
    const pulled = await b.sync.pull();
    expect(pulled.result).toMatchObject({ site: true, customApps: ["Registrations"], forms: ["drop-signup"], config: ["IMAGE_MODEL"], publish: true, appsToReinstall: [{ id: "com.example.reviews" }] });
    expect((await b.site.getSite()).title).toBe("Sole Rotation");
    expect((await b.site.getPage("about"))!.sections).toHaveLength(1);
    expect((await b.forms.get("drop-signup"))!.app).toBe("registrations");
    expect(await b.apps.listRecords("registrations")).toEqual([]);
    expect(b.target()).toMatchObject({ provider: "cloudflare", name: "sole-store", resources: { d1: { id: "d1-uuid" } }, url: "https://sole-store.example.workers.dev", stripeWebhookSecret: null });
    expect(b.target()!.secret).not.toBe("a".repeat(64)); // its own admin secret
    expect(await readFile(join(b.root, ".env"), "utf8")).toContain("IMAGE_MODEL=google/test-image");
    delete process.env.IMAGE_MODEL;

    // B changes something and pushes; A can't push over it without pulling first.
    await b.site.saveSite({ ...(await b.site.getSite()), tagline: "Fresh pairs weekly" });
    await b.sync.push();
    await a.site.saveSite({ ...(await a.site.getSite()), announcement: "Sale" });
    await expect(a.sync.push()).rejects.toThrow(/Pull them first/);
    expect((await a.sync.status()).remoteChanges).toBe(1);
    await a.sync.pull();
    expect((await a.site.getSite()).tagline).toBe("Fresh pairs weekly");
    expect(existsSync(join(a.site.dir, ".opensell", "assistant.json"))).toBe(true); // local secrets untouched
  });

  it("accepts repository addresses and refuses anything else", () => {
    for (const ok of ["https://github.com/matt/store", "https://github.com/matt/store.git", "git@github.com:matt/store.git", "ssh://git@github.com/matt/store.git"]) expect(validRemote(ok)).toBe(true);
    for (const bad of ["--upload-pack=touch /tmp/x", "file:///etc", "/tmp/repo", "http://github.com/a/b", "https://github.com/a"]) expect(validRemote(bad)).toBe(false);
  });
});
