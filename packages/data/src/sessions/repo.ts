import type { Db } from "../db/index.ts";

export interface AgentSession {
  id: string;
  provider: string;
  transcript: unknown[];
}

export class SessionRepo {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async get(id: string): Promise<AgentSession | null> {
    const row = await this.db.selectFrom("agent_sessions").selectAll().where("id", "=", id).executeTakeFirst();
    return row ? { id: row.id, provider: row.provider, transcript: JSON.parse(row.transcript) } : null;
  }

  async save(session: AgentSession): Promise<void> {
    const values = {
      id: session.id,
      provider: session.provider,
      transcript: JSON.stringify(session.transcript),
      updated_at: new Date().toISOString(),
    };
    await this.db
      .insertInto("agent_sessions")
      .values(values)
      .onConflict((oc) => oc.column("id").doUpdateSet({ provider: values.provider, transcript: values.transcript, updated_at: values.updated_at }))
      .execute();
  }
}
