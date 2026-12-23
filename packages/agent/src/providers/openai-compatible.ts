import { z } from "zod";
import { runTool } from "../run-tool.ts";
import { KEEP_RECENT_IMAGE_MESSAGES, type CallUsage, type ModelProvider, type ToolAction, type TurnInput, type TurnResult } from "../types.ts";

const MAX_ITERATIONS = 12;

export interface OpenAICompatibleOptions {
  name: string;
  baseUrl: string; // e.g. https://openrouter.ai/api/v1
  apiKey?: string;
  model: string;
  headers?: Record<string, string>;
}

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cost?: number; // OpenRouter: actual USD charged for the call
}

type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ContentPart[] | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  [extra: string]: unknown; // provider extras (e.g. OpenRouter reasoning_details) are passed back untouched
}

/**
 * Any OpenAI-style Chat Completions endpoint: OpenRouter, Ollama, LM Studio, vLLM…
 * Assistant messages are stored exactly as returned so provider-specific fields
 * round-trip on the next request.
 */
export class OpenAICompatibleProvider implements ModelProvider {
  readonly name: string;
  readonly model: string;
  private opts: OpenAICompatibleOptions;
  private prices: Promise<Map<string, { input: number; output: number }>> | undefined;

  constructor(opts: OpenAICompatibleOptions) {
    this.name = opts.name;
    this.model = opts.model;
    this.opts = opts;
  }

  async runTurn(input: TurnInput): Promise<TurnResult> {
    const content: ChatMessage["content"] = input.images?.length
      ? [{ type: "text", text: input.message }, ...input.images.map((i) => ({ type: "image_url" as const, image_url: { url: `data:${i.mimeType};base64,${i.data}` } }))]
      : input.message;
    const messages: ChatMessage[] = [...dropOldImages(input.transcript as ChatMessage[]), { role: "user", content }];
    const toolsByName = new Map(input.tools.map((t) => [t.name, t]));
    const tools = input.tools.map((t) => {
      const { $schema: _, ...parameters } = z.toJSONSchema(t.input, { io: "input" });
      return { type: "function", function: { name: t.name, description: t.description, parameters } };
    });
    const actions: ToolAction[] = [];

    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const { message, usage, model } = await this.complete([{ role: "system", content: input.system }, ...messages], tools);
      messages.push(message);
      input.onEvent?.({ type: "usage", usage: await this.callUsage(model, usage) });

      if (!message.tool_calls?.length) {
        return { text: textOf(message.content).trim(), transcript: messages, actions };
      }

      const results = await Promise.all(
        message.tool_calls.map(async (call) => {
          let args: unknown;
          try {
            args = JSON.parse(call.function.arguments || "{}");
          } catch {
            args = undefined;
          }
          const action =
            args === undefined
              ? { tool: call.function.name, input: call.function.arguments, ok: false, result: { error: "Arguments were not valid JSON" } }
              : await runTool(toolsByName.get(call.function.name), call.function.name, args, { emit: input.onEvent });
          actions.push(action);
          input.onEvent?.({ type: "action", action });
          return { role: "tool", tool_call_id: call.id, content: JSON.stringify(action.result) } satisfies ChatMessage;
        }),
      );
      messages.push(...results);
    }

    return { text: "I stopped after too many steps. Try breaking the request down.", transcript: messages, actions };
  }

  private async complete(messages: ChatMessage[], tools: unknown[]) {
    if (!this.opts.apiKey) {
      throw new Error(`The AI provider isn't set up yet. Add an API key for ${this.name} to the .env file and restart Open Sell.`);
    }
    const res = await fetch(`${this.opts.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.opts.apiKey}`,
        ...this.opts.headers,
      },
      body: JSON.stringify({
        model: this.opts.model,
        messages,
        tools: tools.length ? tools : undefined,
        usage: { include: true }, // OpenRouter: include the call's cost; ignored elsewhere
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      model?: string;
      choices?: { message: ChatMessage }[];
      usage?: ChatUsage;
      error?: { message?: string };
    } | null;
    if (!res.ok || !body?.choices?.[0]) {
      throw new Error(`${this.name} request failed (${res.status}): ${body?.error?.message ?? "no response"}`);
    }
    return { message: body.choices[0].message, usage: body.usage ?? {}, model: body.model ?? this.opts.model };
  }

  private async callUsage(model: string, u: ChatUsage): Promise<CallUsage> {
    const inputTokens = u.prompt_tokens ?? 0;
    const outputTokens = u.completion_tokens ?? 0;
    let costUsd = typeof u.cost === "number" ? u.cost : null;
    if (costUsd === null) {
      const prices = await this.priceList();
      const p = prices.get(model) ?? prices.get(this.opts.model);
      if (p) costUsd = inputTokens * p.input + outputTokens * p.output;
    }
    return { model, inputTokens, outputTokens, costUsd };
  }

  /** Per-token prices from the endpoint's model list (OpenRouter publishes them; local servers don't). */
  private priceList() {
    this.prices ??= fetch(`${this.opts.baseUrl.replace(/\/+$/, "")}/models`)
      .then((r) => r.json() as Promise<{ data?: { id: string; pricing?: { prompt?: string; completion?: string } }[] }>)
      .then((body) => {
        const map = new Map<string, { input: number; output: number }>();
        for (const m of body.data ?? []) {
          const input = Number(m.pricing?.prompt);
          const output = Number(m.pricing?.completion);
          if (Number.isFinite(input) && Number.isFinite(output)) map.set(m.id, { input, output });
        }
        return map;
      })
      .catch(() => new Map());
    return this.prices;
  }
}

function textOf(content: ChatMessage["content"]): string {
  if (typeof content === "string") return content;
  return (content ?? []).map((p) => (p.type === "text" ? p.text : "")).join("");
}

/** Keeps images only in the most recent messages that have them; older ones become a short note. */
function dropOldImages(messages: ChatMessage[]): ChatMessage[] {
  let kept = 0;
  return [...messages]
    .reverse()
    .map((m) => {
      if (m.role !== "user" || !Array.isArray(m.content) || !m.content.some((p) => p.type === "image_url")) return m;
      if (++kept <= KEEP_RECENT_IMAGE_MESSAGES) return m;
      const n = m.content.filter((p) => p.type === "image_url").length;
      return { ...m, content: [...m.content.filter((p) => p.type === "text"), { type: "text" as const, text: `[${n} image${n > 1 ? "s" : ""} shared earlier, no longer attached]` }] };
    })
    .reverse();
}
