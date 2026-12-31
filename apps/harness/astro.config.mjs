import node from "@astrojs/node";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// Native modules must be loaded from node_modules at runtime, not bundled (Tailwind's compiler,
// used by the site builder, is one; the harness depends on it directly so it resolves from dist/).
const EXTERNAL = ["better-sqlite3", "sharp", "@tailwindcss/node", "@tailwindcss/oxide"];

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  integrations: [react()],
  server: { port: 4400 },
  vite: {
    plugins: [tailwindcss()],
    ssr: { external: EXTERNAL },
    environments: { ssr: { resolve: { external: EXTERNAL } }, prerender: { resolve: { external: EXTERNAL } } },
  },
});
