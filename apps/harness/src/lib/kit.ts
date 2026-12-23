import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { STORE_BLOCK_TYPES } from "./store-theme.ts";
import { THEME_OVERRIDES_STUB } from "./themes.ts";

/**
 * Syncs Open Sell's storefront kit (apps/harness/storefront) into an EmDash site, local or
 * Cloudflare, and wires it in: the cart into the header, the kit's blocks into the renderer.
 *
 * New kit files are copied; kit files Open Sell installed earlier are upgraded only if
 * nobody has edited them since (tracked by hash in .opensell/kit.json), so the merchant's
 * or a developer's changes always stick. Kit files Open Sell has retired are removed the
 * same way: only if nobody has edited them. Returns true if anything in the site changed.
 */
export function installKit(dir: string, kitDir: string, log: (line: string) => void): boolean {
  const manifestPath = join(dir, ".opensell/kit.json");
  const manifest: { files: Record<string, string> } = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, "utf8"))
    : { files: {} };
  let changed = false;

  const kitFiles = new Set<string>();
  for (const file of listFiles(join(kitDir, "src"))) {
    const rel = relative(kitDir, file); // e.g. src/components/opensell/Cart.astro
    kitFiles.add(rel);
    const target = join(dir, rel);
    const kit = readFileSync(file);
    const kitHash = sha256(kit);
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, kit);
      manifest.files[rel] = kitHash;
      changed = true;
      continue;
    }
    const current = readFileSync(target);
    const currentHash = sha256(current);
    if (currentHash === kitHash) {
      manifest.files[rel] = kitHash;
      continue;
    }
    // Files from before the manifest existed count as untouched if they still carry the kit's marker.
    const untouched = manifest.files[rel] ? manifest.files[rel] === currentHash : current.toString().includes("Added by Open Sell");
    if (untouched) {
      writeFileSync(target, kit);
      manifest.files[rel] = kitHash;
      changed = true;
    } else if (manifest.files[rel] !== kitHash) {
      // Only worth mentioning when there's actually a newer kit version being held back.
      log(`Kept your edited ${rel} (Open Sell's newer version wasn't applied)`);
    }
  }
  for (const [rel, hash] of Object.entries(manifest.files)) {
    if (kitFiles.has(rel)) continue;
    const target = join(dir, rel);
    if (existsSync(target) && sha256(readFileSync(target)) !== hash) {
      log(`Kept your edited ${rel}, which Open Sell no longer uses`);
      continue;
    }
    if (existsSync(target)) changed = true;
    rmSync(target, { force: true });
    delete manifest.files[rel];
  }

  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  if (addCartToHeader(dir, log)) changed = true;
  if (addBlocksToRenderer(dir, log)) changed = true;
  // The theme is served by the kit's middleware; the template's own theme file is for overrides.
  const overrides = join(dir, "src/styles/theme.css");
  if (existsSync(overrides) && /^\/\*\s*(StoreRig|Open Sell) "[^"]+" theme/.test(readFileSync(overrides, "utf8"))) {
    writeFileSync(overrides, THEME_OVERRIDES_STUB);
    changed = true;
  }
  return changed;
}

/** Maps the kit's page blocks to their components in the template's block renderer. */
function addBlocksToRenderer(dir: string, log: (line: string) => void): boolean {
  const file = join(dir, "src/components/MarketingBlocks.astro");
  if (!existsSync(file)) return false;
  let source = readFileSync(file, "utf8");
  const mapping = "defineBlockComponents<PageContentBlock>({";
  if (!source.includes(mapping)) {
    log("Couldn't find the block renderer in src/components/MarketingBlocks.astro, so Open Sell blocks won't render");
    return false;
  }
  const before = source;
  for (const { def, component } of STORE_BLOCK_TYPES) {
    if (source.includes(`${def.slug}: ${component.name}`)) continue;
    // Both edits go in the frontmatter: the import after the existing imports, the entry into the mapping.
    const importLine = `import ${component.name} from "${component.path}"; // added by Open Sell`;
    if (!source.includes(importLine)) source = source.replace(/^(import [^\n]+\n)(?!import )/m, `$1${importLine}\n`);
    source = source.replace(mapping, `${mapping}\n\t${def.slug}: ${component.name},`);
  }
  if (source === before) return false;
  writeFileSync(file, source);
  return true;
}

/** Puts <OpenSellCart /> at the start of the template's header actions. Skips layouts it doesn't recognise. */
function addCartToHeader(dir: string, log: (line: string) => void): boolean {
  const layout = join(dir, "src/layouts/Base.astro");
  if (!existsSync(layout)) return false;
  const source = readFileSync(layout, "utf8");
  if (source.includes("OpenSellCart")) return false;
  const anchor = '<div class="nav__actions">';
  const imports = source.indexOf("\n---", 3); // end of the frontmatter
  if (!source.includes(anchor) || imports === -1) {
    log("Couldn't find the header in src/layouts/Base.astro, so the cart button wasn't added");
    return false;
  }
  const patched =
    source.slice(0, imports) +
    '\nimport OpenSellCart from "../components/opensell/Cart.astro"; // added by Open Sell' +
    source.slice(imports).replace(anchor, `${anchor}\n\t\t\t\t\t<OpenSellCart />`);
  writeFileSync(layout, patched);
  return true;
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)]));
}
