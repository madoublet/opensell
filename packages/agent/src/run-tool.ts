import { z } from "zod";
import type { AgentTool, ToolAction, ToolContext } from "./types.ts";

/** Validates a model-supplied tool input and runs the tool. Never throws: failures come back as an error result for the model. */
export async function runTool(tool: AgentTool | undefined, name: string, rawInput: unknown, ctx: ToolContext = {}): Promise<ToolAction> {
  if (!tool) return { tool: name, input: rawInput, ok: false, result: { error: `Unknown tool ${name}` } };
  const parsed = tool.input.safeParse(rawInput);
  if (!parsed.success) {
    return { tool: name, input: rawInput, ok: false, result: { error: z.prettifyError(parsed.error) } };
  }
  ctx.emit?.({ type: "tool", tool: name, input: parsed.data });
  try {
    const result = await tool.run(parsed.data, ctx);
    return { tool: name, input: parsed.data, ok: true, result, display: tool.display?.(result) };
  } catch (err) {
    const message = err instanceof z.ZodError ? z.prettifyError(err) : err instanceof Error ? err.message : String(err);
    return { tool: name, input: parsed.data, ok: false, result: { error: message } };
  }
}
