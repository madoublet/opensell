import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The harness's React components use the `@/` alias and the automatic JSX runtime.
  resolve: { alias: { "@": fileURLToPath(new URL("./apps/harness/src", import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  test: {
    include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts", "apps/*/src/**/*.test.tsx"],
  },
});
