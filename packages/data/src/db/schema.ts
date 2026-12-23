export type InboxKind = "order" | "message" | "approval";

export interface InboxItemTable {
  id: string; // ULID
  kind: InboxKind;
  source: string; // e.g. "stripe", "agent"
  external_id: string; // unique per source; makes syncs idempotent
  title: string;
  body: string | null;
  amount: number | null; // minor units
  currency: string | null;
  created_at: string; // ISO 8601
  read_at: string | null;
}

export interface AgentSessionTable {
  id: string;
  provider: string;
  /** Provider-native transcript (JSON). Opaque to everything but the provider that wrote it. */
  transcript: string;
  updated_at: string;
}

/** Registry of custom apps. Each app's records live in its own `app_<slug>` table. */
export interface CustomAppTable {
  slug: string;
  definition: string; // AppDef JSON
  created_at: string;
  updated_at: string;
}

/** One row per model call, so spend can be totalled per session or per day. */
export interface AiUsageTable {
  id: string;
  session_id: string;
  agent: string; // assistant | builder | designer
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
  created_at: string;
}

/** Website forms that write into a custom app. */
export interface SiteFormTable {
  id: string;
  definition: string;
  created_at: string;
  updated_at: string;
}

export interface CheckpointTable {
  id: string;
  created_at: string;
  label: string;
  source: string;
  session_id: string | null;
  snapshot: string;
  changes: string | null;
  external: string | null;
  undoes: string | null;
  undone_by: string | null;
}

export interface Database {
  inbox_items: InboxItemTable;
  agent_sessions: AgentSessionTable;
  custom_apps: CustomAppTable;
  ai_usage: AiUsageTable;
  site_forms: SiteFormTable;
  checkpoints: CheckpointTable;
}
