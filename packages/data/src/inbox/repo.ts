import { ulid } from "../db/ids.ts";
import type { Db } from "../db/index.ts";
import type { InboxKind } from "../db/schema.ts";

export interface InboxItem {
  id: string;
  kind: InboxKind;
  source: string;
  externalId: string;
  title: string;
  body: string | null;
  amount: number | null;
  currency: string | null;
  createdAt: string;
  readAt: string | null;
}

export type NewInboxItem = Omit<InboxItem, "id" | "readAt">;

export class InboxRepo {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async list(limit = 100): Promise<InboxItem[]> {
    const rows = await this.db
      .selectFrom("inbox_items")
      .selectAll()
      .orderBy("created_at", "desc")
      .limit(limit)
      .execute();
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      source: r.source,
      externalId: r.external_id,
      title: r.title,
      body: r.body,
      amount: r.amount,
      currency: r.currency,
      createdAt: r.created_at,
      readAt: r.read_at,
    }));
  }

  /** Inserts the item unless one with the same source + externalId already exists. Returns true if inserted. */
  async add(item: NewInboxItem): Promise<boolean> {
    const result = await this.db
      .insertInto("inbox_items")
      .values({
        id: ulid(),
        kind: item.kind,
        source: item.source,
        external_id: item.externalId,
        title: item.title,
        body: item.body,
        amount: item.amount,
        currency: item.currency,
        created_at: item.createdAt,
      })
      .onConflict((oc) => oc.columns(["source", "external_id"]).doNothing())
      .executeTakeFirst();
    return Number(result.numInsertedOrUpdatedRows ?? 0) > 0;
  }

  async markRead(id: string): Promise<void> {
    await this.db
      .updateTable("inbox_items")
      .set({ read_at: new Date().toISOString() })
      .where("id", "=", id)
      .where("read_at", "is", null)
      .execute();
  }

  /** Marks everything (optionally of one kind) as read, e.g. when the merchant opens Orders. */
  async markAllRead(kind?: InboxKind): Promise<void> {
    let q = this.db.updateTable("inbox_items").set({ read_at: new Date().toISOString() }).where("read_at", "is", null);
    if (kind) q = q.where("kind", "=", kind);
    await q.execute();
  }

  /** External ids (e.g. Stripe session ids) the merchant hasn't seen yet. */
  async unreadExternalIds(source: string): Promise<Set<string>> {
    const rows = await this.db
      .selectFrom("inbox_items")
      .select("external_id")
      .where("source", "=", source)
      .where("read_at", "is", null)
      .execute();
    return new Set(rows.map((r) => r.external_id));
  }

  async unreadCount(): Promise<number> {
    const row = await this.db
      .selectFrom("inbox_items")
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .where("read_at", "is", null)
      .executeTakeFirstOrThrow();
    return Number(row.n);
  }
}
