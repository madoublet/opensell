import { DatabaseSync } from "node:sqlite";
import type { AttributeValue } from "@aws-sdk/client-dynamodb";
import type { D1Database } from "./cloudflare/d1.ts";
import type { Dynamo } from "./aws/dynamo.ts";

/** Cloudflare D1's API over Node's built-in SQLite. */
export function fakeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  const statement = (sql: string, values: unknown[] = []) => ({
    bind: (...v: unknown[]) => statement(sql, v),
    run: async () => db.prepare(sql).run(...(values as never[])),
    all: async <T>() => ({ results: db.prepare(sql).all(...(values as never[])) as T[] }),
    first: async <T>() => (db.prepare(sql).get(...(values as never[])) as T) ?? null,
  });
  return { prepare: (sql) => statement(sql), batch: async (s) => Promise.all(s.map((x) => x.run())) };
}

type Item = Record<string, AttributeValue>;
const plain = (v: AttributeValue | undefined) => (v === undefined ? undefined : "S" in v ? v.S : "N" in v ? Number(v.N) : undefined);

/**
 * Just enough of DynamoDB for dynamo.ts: Put/Delete/Query, and UpdateItem with the
 * `ADD … SET …` and `SET …` expressions and conditions that file uses.
 */
export function fakeDynamo(): Dynamo & { items: Map<string, Item> } {
  const items = new Map<string, Item>();
  const id = (key: Item) => `${key.pk!.S}\u0000${key.sk!.S}`;
  const fail = () => Object.assign(new Error("The conditional request failed"), { name: "ConditionalCheckFailedException" });
  const condition = (expr: string | undefined, item: Item | undefined, names: Record<string, string> = {}, values: Item = {}) => {
    if (!expr) return true;
    const attr = (n: string) => item?.[names[n] ?? n];
    if (expr === "attribute_not_exists(pk)") return !item;
    const m = /^attribute_exists\(pk\) AND \(attribute_not_exists\((#\w+)\) OR (#\w+) < (:\w+)\)$/.exec(expr);
    if (m) return Boolean(item) && (!attr(m[1]!) || String(plain(attr(m[2]!))) < String(plain(values[m[3]!])));
    throw new Error(`fakeDynamo: unsupported condition ${expr}`);
  };
  return {
    items,
    async send(command: unknown) {
      const name = (command as object).constructor.name;
      const input = (command as { input: Record<string, any> }).input;
      switch (name) {
        case "PutItemCommand": {
          if (!condition(input.ConditionExpression, items.get(id(input.Item)))) throw fail();
          items.set(id(input.Item), structuredClone(input.Item));
          return {};
        }
        case "DeleteItemCommand":
          items.delete(id(input.Key));
          return {};
        case "UpdateItemCommand": {
          const key = id(input.Key);
          const names: Record<string, string> = input.ExpressionAttributeNames ?? {};
          const values: Item = input.ExpressionAttributeValues ?? {};
          const existing = items.get(key);
          if (!condition(input.ConditionExpression, existing, names, values)) throw fail();
          const item: Item = structuredClone(existing ?? { ...input.Key });
          for (const clause of (input.UpdateExpression as string).split(/\s(?=ADD |SET )/)) {
            const [verb, ...rest] = clause.trim().split(" ");
            for (const part of rest.join(" ").split(",")) {
              if (verb === "ADD") {
                const [n, v] = part.trim().split(/\s+/);
                item[names[n!]!] = { N: String(Number(item[names[n!]!]?.N ?? 0) + Number(values[v!]!.N)) };
              } else {
                const [n, v] = part.split("=").map((x) => x.trim());
                item[names[n!] ?? n!] = values[v!]!;
              }
            }
          }
          items.set(key, item);
          return { Attributes: item };
        }
        case "QueryCommand": {
          const values: Item = input.ExpressionAttributeValues;
          let list = [...items.values()].filter((i) => i.pk!.S === values[":pk"]!.S && (!values[":from"] || i.sk!.S! >= values[":from"].S!));
          list.sort((a, b) => a.sk!.S!.localeCompare(b.sk!.S!));
          if (input.ScanIndexForward === false) list.reverse();
          if (input.ExclusiveStartKey) list = list.slice(list.findIndex((i) => id(i) === id(input.ExclusiveStartKey)) + 1);
          const page = input.Limit ?? 3; // small pages, so pagination is exercised
          return { Items: list.slice(0, page), LastEvaluatedKey: list.length > page ? list[page - 1] : undefined };
        }
        default:
          throw new Error(`fakeDynamo: unsupported ${name}`);
      }
    },
  };
}
