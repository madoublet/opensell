import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { runTool } from "../run-tool.ts";
import { KEEP_RECENT_IMAGE_MESSAGES, type CallUsage, type ModelProvider, type ToolAction, type TurnInput, type TurnResult } from "../types.ts";

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;

const MAX_ITERATIONS = 12;

/** USD per million tokens (input, output, cache read). Cache writes bill at 1.25× input. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

function callUsage(model: string, u: Anthropic.Beta.Messages.BetaUsage): CallUsage {
  const cacheWrite = u.cache_creation_input_tokens ?? 0;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const p = PRICES[model];
  return {
    model,
    inputTokens: u.input_tokens + cacheWrite + cacheRead,
    outputTokens: u.output_tokens,
    costUsd: p
      ? (u.input_tokens * p.input + cacheWrite * p.input * 1.25 + cacheRead * p.cacheRead + u.output_tokens * p.output) / 1e6
      : null,
  };
}

export interface AnthropicProviderOptions {
  apiKey?: string;
  model?: string;
}

export class AnthropicProvider implements ModelProvider {
  readonly name = "anthropic";
  readonly model: string;
  private client: Anthropic;

  constructor(opts: AnthropicProviderOptions = {}) {
    this.client = new Anthropic({ apiKey: opts.apiKey });
    this.model = opts.model ?? "claude-opus-5-5";
  }

  async runTurn(input: TurnInput): Promise<TurnResult> {
    const content: MessageParam["content"] = input.images?.length
      ? [...input.images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mimeType, data: i.data } })), { type: "text" as const, text: input.message }]
      : input.message;
    const messages = [...dropOldImages(input.transcript as MessageParam[]), { role: "user", content } as MessageParam];
    const toolsByName = new Map(input.tools.map((t) => [t.name, t]));
    const tools = input.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: z.toJSONSchema(t.input, { io: "input" }) as Anthropic.Beta.Messages.BetaTool.InputSchema,
    }));
    const actions: ToolAction[] = [];

    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const response = await this.client.beta.messages
        .create({
          model: this.model,
          max_tokens: 16000,
          system: input.system,
          thinking: { type: "adaptive" },
          output_config: { effort: "medium" },
          // Retry refused requests on a fallback model chosen by the API.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          tools,
          messages,
        })
        .catch((err: unknown) => {
          // Client-side SDK errors (not API/network errors) mean no credentials were found.
          if (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError)) {
            throw new Error("The AI provider isn't set up yet. Add ANTHROPIC_API_KEY to the .env file and restart Open Sell.");
          }
          throw err;
        });

      messages.push({ role: "assistant", content: response.content });
      input.onEvent?.({ type: "usage", usage: callUsage(response.model, response.usage) });

      if (response.stop_reason === "refusal") {
        return { text: "I can't help with that request.", transcript: messages, actions };
      }
      if (response.stop_reason === "pause_turn") continue;

      const toolUses = response.content.filter(
        (b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === "tool_use",
      );
      if (toolUses.length === 0 || response.stop_reason !== "tool_use") {
        return { text: textOf(response.content), transcript: messages, actions };
      }

      const results: ToolResult[] = await Promise.all(
        toolUses.map(async (use) => {
          const action = await runTool(toolsByName.get(use.name), use.name, use.input, { emit: input.onEvent });
          actions.push(action);
          input.onEvent?.({ type: "action", action });
          return {
            type: "tool_result",
            tool_use_id: use.id,
            content: JSON.stringify(action.result),
            is_error: !action.ok,
          } satisfies ToolResult;
        }),
      );
      messages.push({ role: "user", content: results });
    }

    return { text: "I stopped after too many steps. Try breaking the request down.", transcript: messages, actions };
  }
}

function textOf(content: Anthropic.Beta.Messages.BetaContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

/** Keeps images only in the most recent messages that have them; older ones become a short note. */
function dropOldImages(messages: MessageParam[]): MessageParam[] {
  let kept = 0;
  return [...messages]
    .reverse()
    .map((m) => {
      if (m.role !== "user" || !Array.isArray(m.content) || !m.content.some((b) => b.type === "image")) return m;
      if (++kept <= KEEP_RECENT_IMAGE_MESSAGES) return m;
      const n = m.content.filter((b) => b.type === "image").length;
      return { ...m, content: [...m.content.filter((b) => b.type !== "image"), { type: "text" as const, text: `[${n} image${n > 1 ? "s" : ""} shared earlier, no longer attached]` }] };
    })
    .reverse();
}
