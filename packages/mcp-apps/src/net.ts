import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

/**
 * The only way Open Sell reaches an app (docs/apps.md → Transport and outbound rules): HTTPS,
 * no redirects, a timeout and a size cap, and never to private, loopback, link-local or cloud
 * metadata addresses. The address check happens inside the connection's own DNS lookup, so the
 * address that was checked is the one connected to (no DNS rebinding).
 */

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** The raw body, for images. */
  bytes?: Buffer;
}

export interface HttpRequest {
  method: "GET" | "POST" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
}

/** How Open Sell makes outbound requests to apps; tests pass a fake. */
export type Fetcher = (url: string, req: HttpRequest) => Promise<HttpResponse>;

export class NetworkError extends Error {}

function v4Private(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

/** Addresses an app's server may never resolve to. */
export function isBlockedAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return v4Private(ip);
  if (kind !== 6) return true;
  const v = ip.toLowerCase();
  if (v === "::" || v === "::1") return true;
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]!);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v) || v.startsWith("64:ff9b:") || v.startsWith("2001:db8");
}

const isLoopback = (host: string) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(host);

/**
 * Node's https with the rules above. `allowLocal` (OPENSELL_APPS_ALLOW_LOCAL=1, development only)
 * also allows http:// and https:// to this machine, so an app can be built against a local Open Sell.
 */
export function createFetcher(opts: { allowLocal?: boolean } = {}): Fetcher {
  return (rawUrl, req) =>
    new Promise((resolve, reject) => {
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        return reject(new NetworkError("Not a valid address"));
      }
      const local = opts.allowLocal && isLoopback(url.hostname);
      if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return reject(new NetworkError("Apps must use https://"));
      if (url.username || url.password) return reject(new NetworkError("Addresses with credentials aren't allowed"));
      const maxBytes = req.maxBytes ?? 256 * 1024;
      const lookup: typeof dnsLookup = ((hostname: string, options: object, cb: (err: Error | null, address: string | { address: string; family: number }[], family?: number) => void) => {
        dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
          if (err) return cb(err, "");
          const list = addresses as { address: string; family: number }[];
          const bad = list.find((a) => isBlockedAddress(a.address));
          if (bad && !local) return cb(new NetworkError(`${hostname} points at a private address`), "");
          if ((options as { all?: boolean }).all) cb(null, list);
          else cb(null, list[0]!.address, list[0]!.family);
        });
      }) as typeof dnsLookup;
      if (isIP(url.hostname.replace(/^\[|\]$/g, "")) && isBlockedAddress(url.hostname.replace(/^\[|\]$/g, "")) && !local) return reject(new NetworkError("Private addresses aren't allowed"));

      const send = url.protocol === "https:" ? httpsRequest : httpRequest;
      const r = send(url, { method: req.method, headers: { "user-agent": "OpenSell-Apps/1", ...req.headers }, lookup, timeout: req.timeoutMs ?? 15_000 }, (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return reject(new NetworkError("Apps can't redirect"));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new NetworkError(`The app's response was over ${Math.round(maxBytes / 1024)} KB`));
          } else chunks.push(c);
        });
        res.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) if (v != null) headers[k] = Array.isArray(v) ? v.join(", ") : v;
          const bytes = Buffer.concat(chunks);
          resolve({ status, headers, body: bytes.toString("utf8"), bytes });
        });
        res.on("error", reject);
      });
      r.on("timeout", () => r.destroy(new NetworkError("The app took too long to answer")));
      r.on("error", (e) => reject(e instanceof NetworkError ? e : new NetworkError(`Couldn't reach the app (${(e as NodeJS.ErrnoException).code ?? e.message})`)));
      if (req.body) r.write(req.body);
      r.end();
    });
}
