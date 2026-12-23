import { siClaude, siDeepseek, siGooglegemini, siMeta, siMistralai, siOllama, siOpenrouter, siQwen, type SimpleIcon } from "simple-icons";

/** Brand marks from Simple Icons (CC0), matched on the model id. Unknown models get a neutral spark. */
const brands: [RegExp, SimpleIcon][] = [
  [/claude|anthropic/i, siClaude],
  [/gemini|google/i, siGooglegemini],
  [/llama|meta/i, siMeta],
  [/mistral|mixtral/i, siMistralai],
  [/deepseek/i, siDeepseek],
  [/qwen/i, siQwen],
];

const providerNames: Record<string, string> = {
  anthropic: "Anthropic API",
  openrouter: "OpenRouter",
  "openai-compatible": "OpenAI-compatible",
};

/** "anthropic/claude-haiku-5.5" → "Claude Haiku 5.5"; "claude-opus-5-5" → "Claude Opus 5.5". */
export function modelDisplayName(model: string): string {
  const base = model.split("/").pop()!.replace(/:.*$/, "");
  return base
    .replace(/-(\d+)-(\d+)$/, "-$1.$2")
    .split(/[-_]/)
    .map((w) => (/^\d/.test(w) ? w : w[0]!.toUpperCase() + w.slice(1)))
    .join(" ");
}

/** The model maker's mark (Claude, Gemini…), or a neutral spark for unknown models. */
export function ModelLogo({ provider, model, size = 18 }: { provider: string; model: string; size?: number }) {
  const icon =
    brands.find(([re]) => re.test(model))?.[1] ??
    (provider === "openrouter" ? siOpenrouter : provider === "openai-compatible" ? siOllama : null);
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" style={icon ? { color: `#${icon.hex}` } : undefined} aria-hidden="true">
      <path d={icon?.path ?? "M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z"} />
    </svg>
  );
}

export function ModelBadge({ provider, model }: { provider: string; model: string }) {
  return (
    <div className="model-badge" title={`${model} via ${providerNames[provider] ?? provider}`}>
      <span className="model-logo" aria-hidden="true">
        <ModelLogo provider={provider} model={model} />
      </span>
      <span className="model-text">
        <strong>{modelDisplayName(model)}</strong>
        <span>via {providerNames[provider] ?? provider}</span>
      </span>
    </div>
  );
}
