import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { siteHeaders } from "../common.ts";
import type { DeployBundle, DeployContext, PublishTarget } from "../types.ts";
import { createAws, originSecret, type AwsClients } from "./target.ts";

const err = (name: string) => Object.assign(new Error(name), { name });

/** A pretend AWS account: just the state the target reads back, and every call it made. */
function fakeAccount() {
  const calls: string[] = [];
  const bucket = new Map<string, { md5: string; type: string; cache: string }>();
  const state = {
    bucket: false,
    table: false,
    role: false,
    fn: null as null | { sha: string; env: Record<string, string> },
    zip: null as Uint8Array | null,
    fnUrl: false,
    permissions: new Set<string>(),
    oac: [] as { Id: string; Name: string }[],
    cfFunction: false,
    headers: null as null | { Id: string; config: any },
    originPolicy: null as null | { Id: string; Name: string },
    distribution: null as null | { Id: string; DomainName: string; config: any },
  };
  const client = (handlers: Record<string, (input: any) => unknown>) => ({
    async send(command: any) {
      const name = command.constructor.name as string;
      calls.push(name);
      const h = handlers[name];
      if (!h) throw new Error(`unexpected ${name}`);
      return h(command.input);
    },
  });
  const clients: AwsClients = {
    sts: client({ GetCallerIdentityCommand: () => ({ Account: "123456789012" }) }),
    s3: client({
      HeadBucketCommand: () => {
        if (!state.bucket) throw Object.assign(err("NotFound"), { $metadata: { httpStatusCode: 404 } });
        return {};
      },
      CreateBucketCommand: () => ((state.bucket = true), {}),
      PutPublicAccessBlockCommand: () => ({}),
      PutBucketPolicyCommand: () => ({}),
      ListObjectsV2Command: () => ({ Contents: [...bucket].map(([Key, o]) => ({ Key, ETag: `"${o.md5}"` })), IsTruncated: false }),
      PutObjectCommand: (i) => (bucket.set(i.Key, { md5: createHash("md5").update(i.Body).digest("hex"), type: i.ContentType, cache: i.CacheControl }), {}),
      DeleteObjectsCommand: (i) => (i.Delete.Objects.forEach((o: { Key: string }) => bucket.delete(o.Key)), {}),
    }),
    dynamo: client({
      DescribeTableCommand: () => {
        if (!state.table) throw err("ResourceNotFoundException");
        return {};
      },
      CreateTableCommand: () => ((state.table = true), {}),
      UpdateTimeToLiveCommand: () => ({}),
    }),
    iam: client({
      GetRoleCommand: () => {
        if (!state.role) throw err("NoSuchEntityException");
        return {};
      },
      CreateRoleCommand: () => ((state.role = true), {}),
      AttachRolePolicyCommand: () => ({}),
      PutRolePolicyCommand: () => ({}),
    }),
    lambda: client({
      GetFunctionCommand: () => {
        if (!state.fn) throw err("ResourceNotFoundException");
        return { Configuration: { CodeSha256: state.fn.sha, Environment: { Variables: { ...state.fn.env } } } };
      },
      CreateFunctionCommand: (i) => ((state.zip = i.Code.ZipFile), (state.fn = { sha: createHash("sha256").update(i.Code.ZipFile).digest("base64"), env: i.Environment.Variables }), {}),
      UpdateFunctionCodeCommand: (i) => ((state.fn!.sha = createHash("sha256").update(i.ZipFile).digest("base64")), {}),
      UpdateFunctionConfigurationCommand: (i) => ((state.fn!.env = i.Environment.Variables), {}),
      GetFunctionUrlConfigCommand: () => {
        if (!state.fnUrl) throw err("ResourceNotFoundException");
        return { FunctionUrl: "https://abc123.lambda-url.us-east-1.on.aws/" };
      },
      CreateFunctionUrlConfigCommand: (i) => {
        expect(i).toMatchObject({ AuthType: "NONE", InvokeMode: "RESPONSE_STREAM" });
        state.fnUrl = true;
        return { FunctionUrl: "https://abc123.lambda-url.us-east-1.on.aws/" };
      },
      AddPermissionCommand: (i) => {
        if (state.permissions.has(i.StatementId)) throw err("ResourceConflictException");
        state.permissions.add(i.StatementId);
        return {};
      },
    }),
    cloudfront: client({
      ListOriginAccessControlsCommand: () => ({ OriginAccessControlList: { Items: state.oac } }),
      CreateOriginAccessControlCommand: (i) => {
        const oac = { Id: "OAC1", Name: i.OriginAccessControlConfig.Name };
        state.oac.push(oac);
        return { OriginAccessControl: oac };
      },
      DescribeFunctionCommand: () => {
        if (!state.cfFunction) throw err("NoSuchFunctionExists");
        return { FunctionSummary: { FunctionMetadata: { FunctionARN: "arn:cf-function" } } };
      },
      CreateFunctionCommand: (i) => {
        expect(new TextDecoder().decode(i.FunctionCode)).toContain("index.html");
        return { ETag: "E1" };
      },
      PublishFunctionCommand: () => ((state.cfFunction = true), { FunctionSummary: { FunctionMetadata: { FunctionARN: "arn:cf-function" } } }),
      ListResponseHeadersPoliciesCommand: () => ({ ResponseHeadersPolicyList: { Items: state.headers ? [{ ResponseHeadersPolicy: { Id: state.headers.Id, ResponseHeadersPolicyConfig: state.headers.config } }] : [] } }),
      CreateResponseHeadersPolicyCommand: (i) => ((state.headers = { Id: "RHP1", config: i.ResponseHeadersPolicyConfig }), { ResponseHeadersPolicy: { Id: "RHP1" } }),
      GetResponseHeadersPolicyConfigCommand: () => ({ ETag: "E2", ResponseHeadersPolicyConfig: state.headers!.config }),
      UpdateResponseHeadersPolicyCommand: (i) => ((state.headers!.config = i.ResponseHeadersPolicyConfig), {}),
      ListOriginRequestPoliciesCommand: () => ({ OriginRequestPolicyList: { Items: state.originPolicy ? [{ OriginRequestPolicy: { Id: state.originPolicy.Id, OriginRequestPolicyConfig: { Name: state.originPolicy.Name } } }] : [] } }),
      CreateOriginRequestPolicyCommand: (i) => ((state.originPolicy = { Id: "ORP1", Name: i.OriginRequestPolicyConfig.Name }), { OriginRequestPolicy: { Id: "ORP1" } }),
      ListDistributionsCommand: () => ({ DistributionList: { Items: state.distribution ? [{ Id: state.distribution.Id, DomainName: state.distribution.DomainName, Comment: state.distribution.config.Comment }] : [], IsTruncated: false } }),
      CreateDistributionCommand: (i) => {
        state.distribution = { Id: "DIST1", DomainName: "d111.cloudfront.net", config: i.DistributionConfig };
        return { Distribution: { Id: "DIST1", DomainName: "d111.cloudfront.net" } };
      },
      GetDistributionConfigCommand: () => ({ ETag: "E3", DistributionConfig: state.distribution!.config }),
      UpdateDistributionCommand: (i) => ((state.distribution!.config = i.DistributionConfig), {}),
    }),
    wait: async () => {},
  };
  return { clients, calls, bucket, state };
}

async function site(files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), "os-aws-site-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

describe("AWS deploy target", () => {
  it("sets up and publishes a site, then only sends what changed", async () => {
    const account = fakeAccount();
    const aws = createAws(() => account.clients);
    const workDir = await mkdtemp(join(tmpdir(), "os-aws-work-"));
    const ctx: DeployContext = { env: { AWS_ACCESS_KEY_ID: "AKIA", AWS_SECRET_ACCESS_KEY: "x", AWS_REGION: "us-east-1" }, workDir, log: () => {} };
    expect(aws.ready({}).ok).toBe(false);
    expect(aws.ready(ctx.env).ok).toBe(true);

    const resources = await aws.setup(ctx, "sole-store");
    expect(resources).toEqual({ region: "us-east-1", account: "123456789012", bucket: "sole-store-123456789012", table: "sole-store", role: "sole-store-lambda" });
    expect(await aws.setup(ctx, "sole-store")).toEqual(resources); // safe to run again
    expect(account.calls.filter((c) => c.startsWith("Create"))).toEqual(["CreateBucketCommand", "CreateTableCommand", "CreateRoleCommand"]);

    const target: PublishTarget = { provider: "aws", name: "sole-store", resources, secret: "a".repeat(64), stripeWebhookSecret: null, url: null };
    const publicDir = await site({ "index.html": "<h1>Home</h1>", "about/index.html": "<h1>About</h1>", "404.html": "nope", "assets/site.abc.css": "body{}", "media/logo.png": "png" });
    const bundle: DeployBundle = { publicDir, options: { turnstile: false, assistant: null, shipTo: ["US"] }, headers: siteHeaders(false) };

    const first = await aws.deploy(ctx, target, bundle);
    expect(first.url).toBe("https://d111.cloudfront.net");
    expect(first.resources).toMatchObject({ function: "sole-store", distributionId: "DIST1", domain: "d111.cloudfront.net" });
    expect([...account.bucket.keys()].sort()).toEqual(["404.html", "about/index.html", "assets/site.abc.css", "index.html", "media/logo.png"]);
    expect(account.bucket.get("assets/site.abc.css")).toMatchObject({ type: "text/css; charset=utf-8", cache: "public, max-age=31536000, immutable" });
    expect(account.bucket.get("index.html")!.cache).toBe("public, max-age=0, must-revalidate");
    expect(account.state.fn!.env).toEqual({ OPENSELL_TABLE: "sole-store", OPENSELL_BUCKET: "sole-store-123456789012", OPENSELL_ORIGIN_SECRET: originSecret(target), OPENSELL_SITE_URL: "https://d111.cloudfront.net" });
    expect([...account.state.permissions].sort()).toEqual(["opensell-url", "opensell-url-invoke"]);

    // CloudFront: pages from the private bucket, /api/* to the function with the origin secret, the site's 404 page.
    const dist = account.state.distribution!.config;
    expect(dist.Origins.Items[1]).toMatchObject({ DomainName: "abc123.lambda-url.us-east-1.on.aws", CustomHeaders: { Items: [{ HeaderName: "x-opensell-origin", HeaderValue: originSecret(target) }] } });
    expect(dist.CacheBehaviors.Items[0]).toMatchObject({ PathPattern: "/api/*", TargetOriginId: "api" });
    expect(dist.CustomErrorResponses.Items[0]).toMatchObject({ ErrorCode: 403, ResponsePagePath: "/404.html", ResponseCode: "404" });
    expect(account.state.headers!.config.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy).toContain("script-src 'self'");

    // The function's package is a real zip with one ES module.
    const zipPath = join(workDir, "check.zip");
    await writeFile(zipPath, account.state.zip!);
    expect(execFileSync("unzip", ["-Z1", zipPath]).toString().trim()).toBe("index.mjs");
    expect(execFileSync("unzip", ["-tq", zipPath]).toString()).toMatch(/No errors/);

    // Publishing the same thing again changes nothing.
    account.calls.length = 0;
    await aws.deploy(ctx, { ...target, resources: first.resources! }, bundle);
    expect(account.calls.filter((c) => /^(Create|Update|Put|Delete)/.test(c) && c !== "PutBucketPolicyCommand")).toEqual([]);

    // A changed page, a removed one, and Turnstile switched on.
    await writeFile(join(publicDir, "index.html"), "<h1>Home!</h1>");
    await rm(join(publicDir, "about"), { recursive: true });
    account.calls.length = 0;
    await aws.deploy(ctx, { ...target, resources: first.resources! }, { ...bundle, headers: siteHeaders(true), options: { ...bundle.options, turnstile: true } });
    expect(account.calls.filter((c) => c === "PutObjectCommand")).toHaveLength(1);
    expect(account.calls).toContain("DeleteObjectsCommand");
    expect(account.calls).toContain("UpdateResponseHeadersPolicyCommand");
    expect(account.calls).toContain("UpdateFunctionCodeCommand"); // the bundle's settings changed
    expect(account.bucket.has("about/index.html")).toBe(false);

    // Secrets merge into the function's environment.
    await aws.setSecrets(ctx, { ...target, resources: first.resources! }, { STRIPE_SECRET_KEY: "sk_test_1", OPENSELL_SECRET: target.secret });
    expect(account.state.fn!.env).toMatchObject({ STRIPE_SECRET_KEY: "sk_test_1", OPENSELL_TABLE: "sole-store" });

    // Another computer takes over with a new admin secret: CloudFront and the function follow.
    const handover = { ...target, secret: "b".repeat(64), resources: first.resources! };
    await aws.deploy(ctx, handover, { ...bundle, headers: siteHeaders(true), options: { ...bundle.options, turnstile: true } });
    expect(account.state.distribution!.config.Origins.Items[1].CustomHeaders.Items[0].HeaderValue).toBe(originSecret(handover));
    expect(account.state.fn!.env).toMatchObject({ OPENSELL_ORIGIN_SECRET: originSecret(handover), STRIPE_SECRET_KEY: "sk_test_1" });
  }, 30_000);

  it("refuses to publish a site to another region", async () => {
    const aws = createAws(() => fakeAccount().clients);
    const ctx: DeployContext = { env: { AWS_PROFILE: "x", AWS_REGION: "eu-west-1" }, workDir: tmpdir(), log: () => {} };
    const target: PublishTarget = { provider: "aws", name: "s", resources: { region: "us-east-1", account: "1", bucket: "b", table: "t", role: "r" }, secret: "x", stripeWebhookSecret: null, url: null };
    await expect(aws.deploy(ctx, target, { publicDir: tmpdir(), options: { turnstile: false, assistant: null, shipTo: [] }, headers: [] })).rejects.toThrow(/AWS_REGION=us-east-1/);
  });
});

describe("the Lambda adapter", () => {
  it("answers only CloudFront, as the site, with the viewer's address", async () => {
    process.env.OPENSELL_ORIGIN_SECRET = "origin-secret";
    process.env.OPENSELL_SITE_URL = "https://shop.example";
    process.env.OPENSELL_SECRET = "s".repeat(64);
    const { toRequest, respond } = await import("./lambda.ts");
    const event = (headers: Record<string, string>, path = "/api/opensell/admin", body?: string) => ({
      rawPath: path,
      rawQueryString: "a=1",
      headers: { host: "abc123.lambda-url.us-east-1.on.aws", ...headers },
      body,
      requestContext: { http: { method: body ? "POST" : "GET" } },
    });
    expect((await respond(event({}))).status).toBe(403); // straight to the function URL

    const req = toRequest(event({ "cloudfront-viewer-address": "203.0.113.9:4123", "cloudfront-viewer-country": "NZ", "cf-connecting-ip": "1.1.1.1" }, "/api/event", "{}"), "https://shop.example");
    expect(req.url).toBe("https://shop.example/api/event?a=1");
    expect(req.headers.get("cf-connecting-ip")).toBe("203.0.113.9");
    expect(req.headers.get("cf-ipcountry")).toBe("NZ");
    expect(toRequest(event({ "cloudfront-viewer-address": "2001:db8::1:4123" }), "https://shop.example").headers.get("cf-connecting-ip")).toBe("2001:db8::1");

    const refused = await respond(event({ "x-opensell-origin": "origin-secret", "x-opensell-secret": "wrong", "content-type": "application/json" }, "/api/opensell/admin", JSON.stringify({ op: "ping" })));
    expect(refused.status).toBe(401); // reached the site's admin route, which wants the admin secret
  });
});

describe("Lambda response streaming", () => {
  it("writes the status, headers, cookies and body to Lambda's stream", async () => {
    const meta: unknown[] = [];
    const chunks: string[] = [];
    (globalThis as { awslambda?: unknown }).awslambda = {
      HttpResponseStream: {
        from: (_stream: unknown, m: unknown) => (meta.push(m), { write: (c: Uint8Array | string) => chunks.push(typeof c === "string" ? c : new TextDecoder().decode(c)), end: () => chunks.push("<end>") }),
      },
    };
    try {
      const { pipe } = await import("./lambda.ts");
      const headers = new Headers({ "content-type": "application/x-ndjson" });
      headers.append("set-cookie", "a=1");
      await pipe(new Response('{"type":"text"}\n', { status: 201, headers }), { write: () => {}, end: () => {} });
      expect(meta).toEqual([{ statusCode: 201, headers: { "content-type": "application/x-ndjson" }, cookies: ["a=1"] }]);
      expect(chunks.join("")).toBe('{"type":"text"}\n<end>');
    } finally {
      delete (globalThis as { awslambda?: unknown }).awslambda;
    }
  });
});
