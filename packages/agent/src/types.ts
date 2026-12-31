import type { z } from "zod";

/** What a running tool can do besides return a result: report progress (e.g. another agent's spend). */
export interface ToolContext {
  emit?: (event: TurnEvent) => void;
}

/** A provider-neutral tool. Providers translate these into their own tool format. */
export interface AgentTool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  input: S;
  run(input: z.infer<S>, ctx?: ToolContext): Promise<unknown>;
  /** The input schema to show the model, when it isn't `input` (an installed app's tool, which the app host validates). */
  jsonSchema?: Record<string, unknown>;
  /** Something to show the merchant in the chat for this call (e.g. a generated image). */
  display?(result: unknown): ToolDisplay | undefined;
}

export interface ToolDisplay {
  image?: string; // URL of an image to preview
  /** An installed app's action that waits for the merchant's approval (Approve / Decline in the chat). */
  approval?: { id: string; app: string; tool: string; summary: string };
}

export function defineTool<S extends z.ZodType>(tool: AgentTool<S>): AgentTool {
  return tool as unknown as AgentTool;
}

/** A tool call the agent made during a turn, surfaced to the merchant in the agent pane. */
export interface ToolAction {
  tool: string;
  input: unknown;
  ok: boolean;
  result: unknown;
  display?: ToolDisplay;
  agent?: string; // which agent made the call; absent means the assistant
}

/** Tokens and estimated cost for one model call. */
export interface CallUsage {
  agent?: string; // assistant (default) | builder | designer
  model: string; // the model that actually served the call
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null; // null when pricing is unknown (e.g. local models)
}

/** Progress reported while a turn runs, so the UI can update live. */
export type TurnEvent =
  | { type: "usage"; usage: CallUsage }
  | { type: "action"; action: ToolAction }
  /** A tool about to run (its input already validated), so the UI can show what's being worked on. */
  | { type: "tool"; tool: string; input: unknown }
  /** A teammate (designer, builder) starting or finishing work, so the UI can show it as active. */
  | { type: "activity"; agent: string; state: "start" | "end" };

/** An image the merchant pasted or uploaded (a screenshot, a sketch, a design to copy). */
export interface ImageAttachment {
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  data: string; // base64, no data: prefix
}

/** Images older than this many image-bearing messages are dropped from the transcript, so long chats don't keep paying for them. */
export const KEEP_RECENT_IMAGE_MESSAGES = 2;

export interface TurnInput {
  system: string;
  /** Provider-native transcript from the previous turn; empty for a new session. */
  transcript: unknown[];
  message: string;
  /** Images sent with this message. */
  images?: ImageAttachment[];
  tools: AgentTool[];
  onEvent?: (event: TurnEvent) => void;
}

export interface TurnResult {
  text: string;
  transcript: unknown[];
  actions: ToolAction[];
}

/**
 * A model backend. Each provider owns its own agent loop and transcript format,
 * so provider-specific state (e.g. thinking blocks) round-trips untouched.
 */
export interface ModelProvider {
  readonly name: string;
  /** Configured model id, e.g. claude-opus-5-5 or anthropic/claude-haiku-5.5. */
  readonly model: string;
  runTurn(input: TurnInput): Promise<TurnResult>;
}
