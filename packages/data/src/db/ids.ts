import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32

/**
 * ULID: 26-char, time-sortable text ID (same style EmDash uses). Text IDs keep
 * the schema portable — no autoincrement differences between SQLite and Postgres.
 */
export function ulid(now = Date.now()): string {
  let time = "";
  for (let t = now, i = 0; i < 10; i++, t = Math.floor(t / 32)) time = ALPHABET[t % 32] + time;
  let rand = "";
  for (const byte of randomBytes(16)) rand += ALPHABET[byte % 32];
  return time + rand;
}
