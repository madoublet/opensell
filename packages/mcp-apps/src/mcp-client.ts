import type { Fetcher } from "./net.ts";

/**
 * A minimal MCP client over Streamable HTTP: enough for initialize, tools/list, tools/call and
 * resources/read. Every request goes through the safe fetcher and carries a fresh signed
 * assertion from `authorize`, so each call can be scoped to the tool it's for.
 */

/** The base protocol version Open Sell asks for; servers may answer with an older one they support. */
export const MCP_PROTOCOL_VERSION = "2025-11-25";
/** The MCP Apps extension (UI resources), stable since 2026-01-26. */
export const MCP_APPS_EXTENSION = "io.modelcontextprotocol/ui";
export const MCP_APP_MIME = "text/html;profile=mcp-app";

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface McpToolResult {
  content?: { type: string; text?: string; [k: string]: unknown }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

export class McpError extends Error {
  readonly code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}

type Authorize = (claims: { tool: string | null; scope: string }) => string | null;

export class McpSession {
  private sessionId: string | null = null;
  private protocol: string | null = null;
  private nextId = 1;
  serverInfo: { name?: string; version?: string } = {};
  private url: string;
  private fetch: Fetcher;
  private authorize: Authorize;
  private client = { name: "Open Sell", version: "0.1.0" };

  constructor(url: string, fetch: Fetcher, authorize: Authorize) {
    this.url = url;
    this.fetch = fetch;
    this.authorize = authorize;
  }

  async initialize(): Promise<void> {
    const result = (await this.request("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: { extensions: { [MCP_APPS_EXTENSION]: { mimeTypes: [MCP_APP_MIME] } } },
      clientInfo: this.client,
    })) as { protocolVersion?: string; serverInfo?: { name?: string; version?: string } };
    this.protocol = result.protocolVersion ?? MCP_PROTOCOL_VERSION;
    this.serverInfo = result.serverInfo ?? {};
    await this.notify("notifications/initialized");
  }

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const r = (await this.request("tools/list", cursor ? { cursor } : {})) as { tools?: McpTool[]; nextCursor?: string };
      tools.push(...(r.tools ?? []));
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>, meta: Record<string, unknown>, scope: string, timeoutMs?: number): Promise<McpToolResult> {
    return (await this.request("tools/call", { name, arguments: args, _meta: meta }, { tool: name, scope }, timeoutMs)) as McpToolResult;
  }

  async readResource(uri: string): Promise<{ contents?: { uri: string; mimeType?: string; text?: string; blob?: string; _meta?: Record<string, unknown> }[] }> {
    return (await this.request("resources/read", { uri })) as never;
  }

  /** Ends the session on the server (best effort). */
  async close(): Promise<void> {
    if (!this.sessionId) return;
    await this.fetch(this.url, { method: "DELETE", headers: this.headers({ tool: null, scope: "" }) }).catch(() => {});
    this.sessionId = null;
  }

  private headers(claims: { tool: string | null; scope: string }): Record<string, string> {
    const h: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    const token = this.authorize(claims);
    if (token) h.authorization = `Bearer ${token}`;
    if (this.sessionId) h["mcp-session-id"] = this.sessionId;
    if (this.protocol) h["mcp-protocol-version"] = this.protocol;
    return h;
  }

  private async notify(method: string): Promise<void> {
    await this.fetch(this.url, { method: "POST", headers: this.headers({ tool: null, scope: "" }), body: JSON.stringify({ jsonrpc: "2.0", method }) });
  }

  private async request(method: string, params: Record<string, unknown>, claims: { tool: string | null; scope: string } = { tool: null, scope: "" }, timeoutMs?: number): Promise<unknown> {
    const id = this.nextId++;
    const res = await this.fetch(this.url, { method: "POST", headers: this.headers(claims), body: JSON.stringify({ jsonrpc: "2.0", id, method, params }), timeoutMs });
    if (res.status === 401 || res.status === 403) throw new McpError("The app refused Open Sell's credentials", res.status);
    if (res.status === 404 && this.sessionId) throw new McpError("The app ended the session", 404);
    if (res.status < 200 || res.status >= 300) throw new McpError(`The app answered with HTTP ${res.status}`, res.status);
    const sid = res.headers["mcp-session-id"];
    if (sid && method === "initialize") this.sessionId = sid;

    const type = res.headers["content-type"] ?? "";
    const messages: { id?: number; result?: unknown; error?: { code: number; message: string } }[] = [];
    if (type.includes("text/event-stream")) {
      for (const event of res.body.split(/\r?\n\r?\n/)) {
        const data = event
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart())
          .join("\n");
        if (data) {
          try {
            messages.push(JSON.parse(data));
          } catch {
            // not JSON: ignore
          }
        }
      }
    } else {
      try {
        const parsed = JSON.parse(res.body);
        messages.push(...(Array.isArray(parsed) ? parsed : [parsed]));
      } catch {
        throw new McpError("The app sent something that isn't MCP");
      }
    }
    const reply = messages.find((m) => m.id === id);
    if (!reply) throw new McpError("The app didn't answer the request");
    if (reply.error) throw new McpError(reply.error.message || "The app reported an error", reply.error.code);
    return reply.result;
  }
}
