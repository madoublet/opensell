import node from "@astrojs/node";
import react from "@astrojs/react";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  integrations: [react()],
  server: { port: 4400 },
  // Native modules must be loaded from node_modules at runtime, not bundled.
  vite: { ssr: { external: ["better-sqlite3", "sharp"] } },
});
