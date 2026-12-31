/**
 * The store's AWS Lambda, behind CloudFront at /api/*. CloudFront serves the static files from
 * S3 itself; this answers the API with `handleSite`, the site's data in DynamoDB and its secrets
 * in the function's (encrypted) environment. It streams responses, so the shopping assistant's
 * reply arrives as it's written.
 *
 * Only CloudFront may call it: the function URL is public, so every request must carry the
 * origin secret CloudFront adds (x-opensell-origin).
 */
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { handleSite, publishedOptions, type SiteSecrets } from "@opensell/site/backend";
import { dynamoData } from "./dynamo.ts";

/** A Lambda function URL request (payload format 2.0). */
export interface UrlEvent {
  rawPath: string;
  rawQueryString?: string;
  headers?: Record<string, string | undefined>;
  cookies?: string[];
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { http: { method: string; sourceIp?: string } };
}

interface ResponseStream {
  write(chunk: Uint8Array | string): void;
  end(): void;
}
declare const awslambda: undefined | {
  streamifyResponse(handler: (event: UrlEvent, stream: ResponseStream) => Promise<void>): unknown;
  HttpResponseStream: { from(stream: ResponseStream, meta: { statusCode: number; headers: Record<string, string>; cookies?: string[] }): ResponseStream };
};

const env = process.env;
const data = dynamoData(new DynamoDBClient({}), env.OPENSELL_TABLE ?? "");
const s3 = new S3Client({});
const options = publishedOptions();

/** The viewer's address from CloudFront ("198.51.100.10:46532", "2001:db8::1:46532"). */
const viewerIp = (address: string | undefined) => address?.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");

/** Turns a function URL event into a Web Request, as the shopper's browser sent it to the site. */
export function toRequest(event: UrlEvent, siteUrl: string): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(event.headers ?? {})) if (v !== undefined && !k.startsWith("cf-")) headers.set(k, v);
  if (event.cookies?.length) headers.set("cookie", event.cookies.join("; "));
  const ip = viewerIp(event.headers?.["cloudfront-viewer-address"]);
  if (ip) headers.set("cf-connecting-ip", ip);
  const country = event.headers?.["cloudfront-viewer-country"];
  if (country) headers.set("cf-ipcountry", country);
  const method = event.requestContext.http.method;
  const body = event.body === undefined || method === "GET" || method === "HEAD" ? undefined : event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body;
  return new Request(`${siteUrl.replace(/\/+$/, "")}${event.rawPath}${event.rawQueryString ? `?${event.rawQueryString}` : ""}`, { method, headers, body });
}

export async function respond(event: UrlEvent): Promise<Response> {
  if (!env.OPENSELL_ORIGIN_SECRET || event.headers?.["x-opensell-origin"] !== env.OPENSELL_ORIGIN_SECRET) return Response.json({ error: "Not allowed" }, { status: 403 });
  const siteUrl = env.OPENSELL_SITE_URL || `https://${event.headers?.host ?? "localhost"}`;
  const response = await handleSite(toRequest(event, siteUrl), {
    data,
    secrets: env as SiteSecrets,
    options,
    readFile: async (path) => {
      try {
        const out = await s3.send(new GetObjectCommand({ Bucket: env.OPENSELL_BUCKET, Key: path.replace(/^\/+/, "") }));
        return (await out.Body?.transformToString("utf-8")) ?? null;
      } catch {
        return null;
      }
    },
    allow: data.allow,
  });
  return response ?? new Response("Not found", { status: 404 });
}

/** Writes a Web Response to Lambda's response stream. */
export async function pipe(response: Response, stream: ResponseStream) {
  const headers: Record<string, string> = {};
  response.headers.forEach((v, k) => k !== "set-cookie" && (headers[k] = v));
  const out = awslambda!.HttpResponseStream.from(stream, { statusCode: response.status, headers, cookies: response.headers.getSetCookie() });
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out.write(value);
    }
  } else out.write(""); // Lambda needs at least one write to send the status and headers
  out.end();
}

// `awslambda` is the Node.js runtime's global; elsewhere (tests) there's no handler.
export const handler = typeof awslambda !== "undefined" && typeof awslambda?.streamifyResponse === "function" ? awslambda.streamifyResponse(async (event, stream) => pipe(await respond(event), stream)) : undefined;
