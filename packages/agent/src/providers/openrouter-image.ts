import type { CallUsage } from "../types.ts";

export interface GeneratedImage {
  data: Uint8Array;
  mimeType: string;
  usage: CallUsage;
}

/** An image model (the Designer agent). */
export interface ImageGenerator {
  readonly name: string;
  readonly model: string;
  generate(input: { prompt: string; aspectRatio: string }): Promise<GeneratedImage>;
}

/** Image generation through OpenRouter's chat completions with image output. */
export class OpenRouterImageGenerator implements ImageGenerator {
  readonly name = "openrouter";
  readonly model: string;
  private apiKey: string | undefined;

  constructor(opts: { apiKey?: string; model: string }) {
    this.apiKey = opts.apiKey;
    this.model = opts.model;
  }

  async generate(input: { prompt: string; aspectRatio: string }): Promise<GeneratedImage> {
    if (!this.apiKey) throw new Error("Image generation needs an OpenRouter API key (OPENROUTER_API_KEY in .env)");
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}`, "X-Title": "Open Sell" },
      body: JSON.stringify({
        model: this.model,
        modalities: ["image", "text"],
        image_config: { aspect_ratio: input.aspectRatio },
        usage: { include: true },
        messages: [{ role: "user", content: input.prompt }],
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      model?: string;
      choices?: { message: { images?: { image_url: { url: string } }[]; content?: string | null } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
      error?: { message?: string };
    } | null;
    if (!res.ok || !body?.choices?.[0]) throw new Error(`Image generation failed (${res.status}): ${body?.error?.message ?? "no response"}`);
    const url = body.choices[0].message.images?.[0]?.image_url.url;
    const match = url && /^data:([^;]+);base64,(.+)$/.exec(url);
    if (!match) throw new Error(body.choices[0].message.content || "The image model didn't return an image. Try a different description.");
    return {
      data: Uint8Array.from(Buffer.from(match[2]!, "base64")),
      mimeType: match[1]!,
      usage: {
        agent: "designer",
        model: body.model ?? this.model,
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
        costUsd: typeof body.usage?.cost === "number" ? body.usage.cost : null,
      },
    };
  }
}
