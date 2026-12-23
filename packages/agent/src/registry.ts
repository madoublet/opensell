import { AnthropicProvider } from "./providers/anthropic.ts";
import { OpenAICompatibleProvider } from "./providers/openai-compatible.ts";
import { OpenRouterImageGenerator, type ImageGenerator } from "./providers/openrouter-image.ts";
import type { ModelProvider } from "./types.ts";

export const DEFAULT_BUILDER_MODEL = "anthropic/claude-sonnet-5.6";
export const DEFAULT_IMAGE_MODEL = "google/gemini-3.1-flash-image";

/**
 * The specialist agents, each with its own model and cost profile. Both run on
 * OpenRouter (one key); set BUILDER_MODEL / IMAGE_MODEL to "off" to disable one.
 */
export function createSpecialists(env: Record<string, string | undefined>): { builder: ModelProvider | null; designer: ImageGenerator | null } {
  const apiKey = env.OPENROUTER_API_KEY ?? env.OPENROUTER_KEY;
  if (!apiKey) return { builder: null, designer: null };
  const builderModel = env.BUILDER_MODEL || DEFAULT_BUILDER_MODEL;
  const imageModel = env.IMAGE_MODEL || DEFAULT_IMAGE_MODEL;
  return {
    builder:
      builderModel === "off"
        ? null
        : new OpenAICompatibleProvider({ name: "openrouter", baseUrl: "https://openrouter.ai/api/v1", apiKey, model: builderModel, headers: { "X-Title": "Open Sell" } }),
    designer: imageModel === "off" ? null : new OpenRouterImageGenerator({ apiKey, model: imageModel }),
  };
}

/** Picks the model backend from environment config. New providers (e.g. OpenClaw) register here. */
export function createProvider(env: Record<string, string | undefined>): ModelProvider {
  const name = env.AI_PROVIDER ?? "anthropic";
  switch (name) {
    case "anthropic":
      return new AnthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL });
    case "openrouter":
      return new OpenAICompatibleProvider({
        name,
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: env.OPENROUTER_API_KEY ?? env.OPENROUTER_KEY,
        model: env.OPENROUTER_MODEL || "anthropic/claude-haiku-5.5",
        headers: { "X-Title": "Open Sell" },
      });
    case "openai-compatible": // Ollama, LM Studio, vLLM, …
      if (!env.AI_BASE_URL || !env.AI_MODEL) throw new Error("Set AI_BASE_URL and AI_MODEL for the openai-compatible provider");
      return new OpenAICompatibleProvider({ name, baseUrl: env.AI_BASE_URL, apiKey: env.AI_API_KEY ?? "none", model: env.AI_MODEL });
    default:
      throw new Error(`Unknown AI_PROVIDER "${name}". Supported: anthropic, openrouter, openai-compatible`);
  }
}
