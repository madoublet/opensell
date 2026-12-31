import type { APIRoute } from "astro";
import { focusFor, type AgentFocus } from "../../../lib/agent-focus.ts";
import type { TurnEvent } from "@opensell/agent";
import { agentTools, errorMessage, getContext, json } from "../../../lib/server.ts";
import { builderPrompt, systemPrompt, type PromptContext } from "../../../lib/system-prompt.ts";
import { commerceInfo } from "../../../lib/commerce.ts";
import type { CheckpointView } from "../../../lib/history.ts";
import type { ImageAttachment } from "@opensell/agent";

/** The agent team (models), plus spend for this chat and today, overall and per agent. */
export const GET: APIRoute = async ({ url }) => {
  const c = await getContext();
  const sessionId = url.searchParams.get("sessionId");
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  let agent: { provider: string; model: string } | null = null;
  let error: string | null = null;
  try {
    const p = c.provider();
    agent = { provider: p.name, model: p.model };
  } catch (err) {
    error = errorMessage(err);
  }
  const { builder, designer } = c.specialists;
  return json({
    agent,
    team: [
      ...(designer ? [{ role: "designer", label: "Designer", provider: designer.name, model: designer.model }] : []),
      ...(builder ? [{ role: "builder", label: "Builder", provider: builder.name, model: builder.model }] : []),
    ],
    error,
    session: sessionId ? await c.usage.totals({ sessionId }) : null,
    sessionByAgent: sessionId ? await c.usage.totalsByAgent({ sessionId }) : {},
    today: await c.usage.totals({ since: startOfDay }),
  });
};

export type AgentRole = "assistant" | "designer" | "builder";

export type AgentStreamEvent =
  | TurnEvent
  | { type: "done"; sessionId: string; text: string; agent: AgentRole }
  | { type: "checkpoint"; checkpoint: CheckpointView }
  | { type: "error"; error: string }
  /** The screen (and item) the assistant is about to change, so the app can open it and make it glow. */
  | { type: "focus"; focus: AgentFocus };

/**
 * Runs one agent turn. Responds with newline-delimited JSON so the agent pane can
 * show tool actions and token spend while the turn is still running.
 */
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export const POST: APIRoute = async ({ request }) => {
  const body = (await request.json()) as { sessionId?: string; message?: string; agent?: AgentRole; images?: ImageAttachment[] };
  const images = body.images ?? [];
  if (images.length > MAX_IMAGES) return json({ error: `Attach up to ${MAX_IMAGES} images at a time` }, 400);
  for (const img of images) {
    if (!IMAGE_TYPES.has(img?.mimeType) || typeof img.data !== "string") return json({ error: "Images must be PNG, JPEG, WebP or GIF" }, 400);
    if (img.data.length * 0.75 > MAX_IMAGE_BYTES) return json({ error: "Each image must be under 5 MB" }, 400);
  }
  const message = body.message?.trim() || (images.length ? "Here's an image." : "");
  if (!message) return json({ error: "message is required" }, 400);

  const c = await getContext();
  // Which agent the merchant picked. The Builder answers directly; the Designer is the
  // assistant steered to image work (it still decides where each image goes).
  const role: AgentRole = body.agent === "builder" || body.agent === "designer" ? body.agent : "assistant";
  if (role === "builder" && !c.specialists.builder) return json({ error: "The Builder isn't set up (BUILDER_MODEL)" }, 400);
  if (role === "designer" && !c.specialists.designer) return json({ error: "The Designer isn't set up (IMAGE_MODEL)" }, 400);
  const sessionId = body.sessionId ?? crypto.randomUUID();
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: AgentStreamEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      const pending: Promise<void>[] = [];
      try {
        const provider = role === "builder" ? c.specialists.builder! : c.provider();
        const existing = await c.sessions.get(sessionId);
        // A transcript is only meaningful to the provider that wrote it.
        const transcript = existing?.provider === provider.name ? existing.transcript : [];

        const promptContext: PromptContext = {
          stripeConfigured: c.commerce !== null,
          commerce: { label: commerceInfo(c.env).label, ...commerceInfo(c.env).capabilities },
          siteUrl: c.storefront.liveUrl ?? "",
          now: new Date(),
          timeZone: c.timeZone,
          team: { designer: c.specialists.designer?.model ?? null, builder: c.specialists.builder?.model ?? null },
        };
        const steer: Record<AgentRole, string> = {
          assistant: "",
          designer:
            "\n\nThe merchant has picked the Designer for this message: treat it as a request for images. Use generate_image (confirm first only for more than 3), then put each image where it belongs.",
          builder:
            "\n\nThe merchant has picked you, the Builder (a stronger model), to work with directly. Take on the request fully yourself.",
        };
        const tools = (await agentTools(c, builderPrompt(promptContext), images)).filter((t) => role !== "builder" || t.name !== "ask_builder");
        const toolsUsed: string[] = [];
        const checkpointId = await c.history?.begin({ label: message, source: "agent", sessionId });
        const result = await provider.runTurn({
          system: systemPrompt(promptContext) + steer[role],
          transcript,
          message,
          images,
          tools,
          onEvent: (e) => {
            if (e.type === "usage") {
              const by = e.usage.agent ?? (role === "builder" ? "builder" : "assistant");
              const via = by === "designer" ? c.specialists.designer?.name : by === "builder" ? c.specialists.builder?.name : provider.name;
              pending.push(c.usage.record({ sessionId, provider: via ?? provider.name, ...e.usage, agent: by }));
              send({ type: "usage", usage: { ...e.usage, agent: by } }); // tagged, so live per-agent totals are right
            } else if (e.type === "action") {
              if (e.action.ok) toolsUsed.push(e.action.tool);
              send({ type: "action", action: { ...e.action, input: undefined, result: undefined } });
            } else if (e.type === "tool") {
              const focus = focusFor(e.tool, e.input); // never forwards the raw input
              if (focus) send({ type: "focus", focus });
            } else {
              send(e);
            }
          },
        });
        await c.sessions.save({ id: sessionId, provider: provider.name, transcript: result.transcript });
        const checkpoint = await c.history?.finish(checkpointId ?? null, toolsUsed).catch(() => null);
        if (checkpoint) send({ type: "checkpoint", checkpoint }); // lets the chat offer Undo
        if (checkpoint) c.storefront.autoPublish(); // site or products changed: keep the live site current
        send({ type: "done", sessionId, text: result.text, agent: role });
      } catch (err) {
        send({ type: "error", error: errorMessage(err) });
      } finally {
        await Promise.allSettled(pending);
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
};
