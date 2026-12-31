import { DeleteItemCommand, PutItemCommand, QueryCommand, UpdateItemCommand, type AttributeValue, type QueryCommandInput } from "@aws-sdk/client-dynamodb";
import { RATE_LIMITS, type AssistantLogEntry, type LimitKind, type SiteData } from "@opensell/site/backend";

/**
 * The site's data in one DynamoDB table (on-demand, key `pk` + `sk`, TTL attribute `expires`):
 *
 *   config     sk = setting key                 value, updated_at
 *   sub        sk = submission id               form_id, data, created_at, claim, claimed_at
 *   stat       sk = day#kind#key                day, kind, key, n
 *   visit      sk = day#hash                    expires after ~13 months
 *   vcount     sk = day                         n (visitors that day)
 *   assist     sk = at#id                       question, answer, tools, cost_micro; expires after 30 days
 *   limit#…    sk = minute window               n; expires after two windows
 */
export interface Dynamo {
  send(command: unknown): Promise<unknown>;
}

type Item = Record<string, AttributeValue>;
const S = (v: string): AttributeValue => ({ S: v });
const N = (v: number): AttributeValue => ({ N: String(v) });
const str = (item: Item, k: string) => item[k]?.S ?? "";
const num = (item: Item, k: string) => Number(item[k]?.N ?? 0);
const epoch = (msFromNow: number) => Math.floor((Date.now() + msFromNow) / 1000);
const DAY = 86_400_000;

export function dynamoData(db: Dynamo, table: string): SiteData & { allow(kind: LimitKind, key: string): Promise<boolean> } {
  async function query(input: Omit<QueryCommandInput, "TableName">, max = Infinity): Promise<Item[]> {
    const items: Item[] = [];
    let start: Item | undefined;
    do {
      const out = (await db.send(new QueryCommand({ TableName: table, ...input, ExclusiveStartKey: start }))) as { Items?: Item[]; LastEvaluatedKey?: Item };
      items.push(...(out.Items ?? []));
      start = out.LastEvaluatedKey;
    } while (start && items.length < max);
    return items.slice(0, max);
  }
  const partition = (pk: string, from?: string): Omit<QueryCommandInput, "TableName"> =>
    from === undefined
      ? { KeyConditionExpression: "pk = :pk", ExpressionAttributeValues: { ":pk": S(pk) } }
      : { KeyConditionExpression: "pk = :pk AND sk >= :from", ExpressionAttributeValues: { ":pk": S(pk), ":from": S(from) } };
  const add = (pk: string, sk: string, n: number, set: Record<string, AttributeValue> = {}) => {
    const names: Record<string, string> = { "#n": "n" };
    const values: Record<string, AttributeValue> = { ":n": N(n) };
    const sets = Object.entries(set).map(([k, v], i) => ((names[`#s${i}`] = k), (values[`:s${i}`] = v), `#s${i} = :s${i}`));
    return db.send(
      new UpdateItemCommand({
        TableName: table,
        Key: { pk: S(pk), sk: S(sk) },
        UpdateExpression: `ADD #n :n${sets.length ? ` SET ${sets.join(", ")}` : ""}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: "UPDATED_NEW",
      }),
    ) as Promise<{ Attributes?: Item }>;
  };
  const conditionFailed = (err: unknown) => (err as { name?: string })?.name === "ConditionalCheckFailedException";

  return {
    ensure: async () => {}, // the table is created at publish
    async getConfig() {
      return Object.fromEntries((await query(partition("config"))).map((i) => [str(i, "sk"), str(i, "value")]));
    },
    async setConfig(entries) {
      const now = new Date().toISOString();
      await Promise.all(
        Object.entries(entries).map(([key, value]) =>
          value === null
            ? db.send(new DeleteItemCommand({ TableName: table, Key: { pk: S("config"), sk: S(key) } }))
            : db.send(new PutItemCommand({ TableName: table, Item: { pk: S("config"), sk: S(key), value: S(value), updated_at: S(now) } })),
        ),
      );
    },
    async addSubmission(s) {
      await db.send(new PutItemCommand({ TableName: table, Item: { pk: S("sub"), sk: S(s.id), form_id: S(s.form_id), data: S(s.data), created_at: S(s.created_at) } }));
    },
    async claimSubmissions(limit) {
      const claim = crypto.randomUUID();
      const now = new Date().toISOString();
      const expired = new Date(Date.now() - 60_000).toISOString();
      const open = (await query(partition("sub"))).filter((i) => !i.claim || str(i, "claimed_at") < expired).slice(0, limit);
      const claimed: Item[] = [];
      for (const item of open) {
        try {
          // Conditional, so two collectors racing for the same submission can't both win.
          await db.send(
            new UpdateItemCommand({
              TableName: table,
              Key: { pk: S("sub"), sk: item.sk! },
              UpdateExpression: "SET #c = :c, #ca = :now",
              ConditionExpression: "attribute_exists(pk) AND (attribute_not_exists(#c) OR #ca < :expired)",
              ExpressionAttributeNames: { "#c": "claim", "#ca": "claimed_at" },
              ExpressionAttributeValues: { ":c": S(claim), ":now": S(now), ":expired": S(expired) },
            }),
          );
          claimed.push(item);
        } catch (err) {
          if (!conditionFailed(err)) throw err;
        }
      }
      return claimed.map((i) => ({ id: str(i, "sk"), form_id: str(i, "form_id"), data: str(i, "data"), created_at: str(i, "created_at") }));
    },
    async deleteSubmissions(ids) {
      await Promise.all(ids.map((id) => db.send(new DeleteItemCommand({ TableName: table, Key: { pk: S("sub"), sk: S(id) } }))));
    },
    async addStats(day, increments) {
      await Promise.all(increments.map(({ kind, key, n }) => add("stat", `${day}#${kind}#${key}`, n, { day: S(day), kind: S(kind), key: S(key) })));
    },
    async stats(since) {
      const [rows, visitors] = await Promise.all([query(partition("stat", since)), query(partition("vcount", since))]);
      return {
        rows: rows.map((i) => ({ day: str(i, "day"), kind: str(i, "kind"), key: str(i, "key"), count: num(i, "n") })),
        visitors: visitors.map((i) => ({ day: str(i, "sk"), count: num(i, "n") })),
      };
    },
    async addVisitor(day, hash) {
      try {
        await db.send(
          new PutItemCommand({ TableName: table, Item: { pk: S("visit"), sk: S(`${day}#${hash}`), expires: N(epoch(400 * DAY)) }, ConditionExpression: "attribute_not_exists(pk)" }),
        );
      } catch (err) {
        if (conditionFailed(err)) return; // already counted today
        throw err;
      }
      await add("vcount", day, 1);
    },
    async logAssistant(e) {
      await db.send(
        new PutItemCommand({
          TableName: table,
          Item: { pk: S("assist"), sk: S(`${e.at}#${e.id}`), id: S(e.id), at: S(e.at), question: S(e.question), answer: S(e.answer), tools: S(e.tools), cost_micro: N(e.cost_micro), expires: N(epoch(30 * DAY)) },
        }),
      );
    },
    async assistantLog(limit): Promise<AssistantLogEntry[]> {
      const items = await query({ ...partition("assist"), ScanIndexForward: false, Limit: limit }, limit);
      return items.map((i) => ({ id: str(i, "id"), at: str(i, "at"), question: str(i, "question"), answer: str(i, "answer"), tools: str(i, "tools"), cost_micro: num(i, "cost_micro") }));
    },
    prune: async () => {}, // DynamoDB's TTL removes expired items
    /** A fixed-window counter per visitor and kind. */
    async allow(kind, key) {
      const { limit, period } = RATE_LIMITS[kind];
      const window = Math.floor(Date.now() / 1000 / period);
      const out = await add(`limit#${kind}#${key.slice(0, 100)}`, String(window), 1, { expires: N(epoch(2 * period * 1000)) });
      return num(out.Attributes ?? {}, "n") <= limit;
    },
  };
}
