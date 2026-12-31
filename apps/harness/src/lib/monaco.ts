/**
 * Monaco, the editor inside VS Code (MIT), bundled with Open Sell rather than loaded from a CDN,
 * with only what the Code view needs: JSON (checked against the site's schemas) and HTML.
 * Its language services run in web workers, built by Vite.
 */
import * as monaco from "monaco-editor/editor/editor.api";
import { jsonDefaults } from "monaco-editor/languages/features/json/register";
import "monaco-editor/languages/features/html/register";
import "monaco-editor/languages/definitions/html/register";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";

(self as { MonacoEnvironment?: monaco.Environment }).MonacoEnvironment = {
  getWorker: (_id, label) => (label === "json" ? new JsonWorker() : label === "html" ? new HtmlWorker() : new EditorWorker()),
};

/** Points the JSON checks and suggestions at the site's schemas (from /api/code). */
export function setSchemas(schemas: { site: object; page: object }) {
  const strip = ({ $schema: _, ...rest }: Record<string, unknown>) => rest; // never fetch a meta-schema
  jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: false,
    enableSchemaRequest: false,
    schemas: [
      { uri: "opensell://schemas/site.json", fileMatch: ["site.json"], schema: strip(schemas.site as Record<string, unknown>) },
      { uri: "opensell://schemas/page.json", fileMatch: ["pages/*.json"], schema: strip(schemas.page as Record<string, unknown>) },
    ],
  });
}

export { monaco };
