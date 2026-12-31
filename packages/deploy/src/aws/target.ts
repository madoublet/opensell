import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CloudFrontClient,
  CreateDistributionCommand,
  CreateFunctionCommand as CreateCfFunctionCommand,
  CreateOriginAccessControlCommand,
  CreateOriginRequestPolicyCommand,
  CreateResponseHeadersPolicyCommand,
  DescribeFunctionCommand,
  GetDistributionConfigCommand,
  GetResponseHeadersPolicyConfigCommand,
  ListDistributionsCommand,
  ListOriginAccessControlsCommand,
  ListOriginRequestPoliciesCommand,
  ListResponseHeadersPoliciesCommand,
  PublishFunctionCommand,
  UpdateDistributionCommand,
  UpdateResponseHeadersPolicyCommand,
  type DistributionConfig,
  type ResponseHeadersPolicyConfig,
} from "@aws-sdk/client-cloudfront";
import { CreateTableCommand, DescribeTableCommand, DynamoDBClient, UpdateTimeToLiveCommand, waitUntilTableExists } from "@aws-sdk/client-dynamodb";
import { AttachRolePolicyCommand, CreateRoleCommand, GetRoleCommand, IAMClient, PutRolePolicyCommand } from "@aws-sdk/client-iam";
import {
  AddPermissionCommand,
  CreateFunctionCommand,
  CreateFunctionUrlConfigCommand,
  GetFunctionCommand,
  GetFunctionUrlConfigCommand,
  LambdaClient,
  UpdateFunctionCodeCommand,
  UpdateFunctionConfigurationCommand,
  waitUntilFunctionActiveV2,
  waitUntilFunctionUpdatedV2,
} from "@aws-sdk/client-lambda";
import { CreateBucketCommand, DeleteObjectsCommand, HeadBucketCommand, ListObjectsV2Command, PutBucketPolicyCommand, PutObjectCommand, PutPublicAccessBlockCommand, S3Client, type BucketLocationConstraint } from "@aws-sdk/client-s3";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { bundle, cacheControl, contentType, listFiles, SRC_DIR } from "../common.ts";
import { zip } from "../zip.ts";
import type { DeployBundle, DeployContext, DeployEnv, DeployTarget, HeaderRule, PublishTarget } from "../types.ts";

/**
 * Amazon Web Services: the static build in a private S3 bucket behind CloudFront, one Lambda for
 * /api/* (lambda.ts, via its function URL as a second CloudFront origin) and a DynamoDB table.
 * Deployed with the AWS SDK using the credentials in .env (AWS_ACCESS_KEY_ID +
 * AWS_SECRET_ACCESS_KEY, or AWS_PROFILE) and AWS_REGION. Every resource is found by name, so a
 * publish that stopped halfway picks up where it left off.
 *
 * resources: { region, account, bucket, table, role, function, distributionId, domain }
 */
export interface AwsClients {
  s3: { send(command: unknown): Promise<any> };
  lambda: { send(command: unknown): Promise<any> };
  dynamo: { send(command: unknown): Promise<any> };
  iam: { send(command: unknown): Promise<any> };
  sts: { send(command: unknown): Promise<any> };
  cloudfront: { send(command: unknown): Promise<any> };
  /** Waits for a Lambda function (and DynamoDB table) to be ready; replaced in tests. */
  wait(kind: "function-active" | "function-updated" | "table", name: string): Promise<void>;
}

const region = (env: DeployEnv) => env.AWS_REGION || env.AWS_DEFAULT_REGION || "us-east-1";

function sdkClients(env: DeployEnv): AwsClients {
  const config = {
    region: region(env),
    ...(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
      ? { credentials: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, sessionToken: env.AWS_SESSION_TOKEN || undefined } }
      : { profile: env.AWS_PROFILE }),
  };
  const lambda = new LambdaClient(config);
  const dynamo = new DynamoDBClient(config);
  return {
    s3: new S3Client(config),
    lambda,
    dynamo,
    iam: new IAMClient(config),
    sts: new STSClient(config),
    cloudfront: new CloudFrontClient({ ...config, region: "us-east-1" }), // CloudFront is global
    async wait(kind, name) {
      const opts = { maxWaitTime: 300, minDelay: 2, maxDelay: 10 };
      if (kind === "table") await waitUntilTableExists({ client: dynamo, ...opts }, { TableName: name });
      else if (kind === "function-active") await waitUntilFunctionActiveV2({ client: lambda, ...opts }, { FunctionName: name });
      else await waitUntilFunctionUpdatedV2({ client: lambda, ...opts }, { FunctionName: name });
    },
  };
}

const LAMBDA_ENTRY = join(SRC_DIR, "aws", "lambda.ts");
const BASIC_EXECUTION = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole";
// AWS-managed CloudFront cache policies.
const CACHING_OPTIMIZED = "658327ea-f89d-4fab-a63d-7e88639e58f6";
const CACHING_DISABLED = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
/** The header CloudFront adds to API requests, so the Lambda answers only requests that came through it. */
const ORIGIN_HEADER = "x-opensell-origin";
/** Request headers the API needs (Host stays the function URL's own). */
const API_HEADERS = ["content-type", "origin", "referer", "user-agent", "accept", "accept-language", "sec-fetch-site", "x-opensell-site", "x-opensell-secret", "stripe-signature", "CloudFront-Viewer-Address", "CloudFront-Viewer-Country"];

/**
 * Pretty URLs on S3, like Cloudflare's: /about and /about/ serve about/index.html. Files with an
 * extension are served as they are; /api/* never reaches this (it goes to the Lambda).
 */
const ROUTER = `function handler(event) {
  var r = event.request;
  var last = r.uri.split("/").pop();
  if (last.indexOf(".") === -1) r.uri = r.uri.replace(/\\/?$/, "/index.html");
  return r;
}`;

const notFound = (err: unknown) => ["NotFound", "NoSuchEntity", "NoSuchEntityException", "ResourceNotFoundException", "NoSuchFunctionExists", "NoSuchBucket"].includes((err as { name?: string })?.name ?? "");
const already = (err: unknown) => ["ResourceConflictException", "EntityAlreadyExists", "EntityAlreadyExistsException", "BucketAlreadyOwnedByYou", "ResourceInUseException"].includes((err as { name?: string })?.name ?? "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The origin secret, derived from the site's admin secret so it never needs storing (and changes with it). */
export const originSecret = (target: PublishTarget) => createHash("sha256").update(`${target.secret}:cloudfront-origin`).digest("hex");

/** Uploads what changed (by MD5, which is S3's ETag for a plain upload) and deletes what's gone. */
export async function syncBucket(s3: AwsClients["s3"], bucket: string, publicDir: string): Promise<{ uploaded: number; deleted: number }> {
  const remote = new Map<string, string>();
  let token: string | undefined;
  do {
    const out = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    for (const o of out.Contents ?? []) remote.set(o.Key, String(o.ETag ?? "").replace(/"/g, ""));
    token = out.IsTruncated ? out.NextContinuationToken : undefined;
  } while (token);

  const local = await listFiles(publicDir);
  let uploaded = 0;
  const queue = [...local];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [path, file] = next;
      const key = path.slice(1);
      const body = await readFile(file);
      if (remote.get(key) === createHash("md5").update(body).digest("hex")) continue;
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType(path), CacheControl: cacheControl(path) }));
      uploaded++;
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  const stale = [...remote.keys()].filter((k) => !local.has(`/${k}`));
  for (let i = 0; i < stale.length; i += 1000) {
    await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: stale.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
  }
  return { uploaded, deleted: stale.length };
}

/** CloudFront's response headers policy for the pages: the site's "/*" header rule. */
export function headersPolicy(name: string, rules: HeaderRule[]): ResponseHeadersPolicyConfig {
  const h = rules.find((r) => r.path === "/*")?.headers ?? {};
  const custom = Object.entries(h).filter(([k]) => !["Content-Security-Policy", "Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy"].includes(k));
  return {
    Name: name,
    Comment: "Open Sell: security headers for the store's pages",
    SecurityHeadersConfig: {
      ...(h["Content-Security-Policy"] && { ContentSecurityPolicy: { Override: true, ContentSecurityPolicy: h["Content-Security-Policy"] } }),
      ...(h["Strict-Transport-Security"] && { StrictTransportSecurity: { Override: true, AccessControlMaxAgeSec: Number(/max-age=(\d+)/.exec(h["Strict-Transport-Security"])?.[1] ?? 31536000), IncludeSubdomains: /includeSubDomains/i.test(h["Strict-Transport-Security"]) } }),
      ...(h["X-Content-Type-Options"] && { ContentTypeOptions: { Override: true } }),
      ...(h["X-Frame-Options"] && { FrameOptions: { Override: true, FrameOption: h["X-Frame-Options"] === "SAMEORIGIN" ? "SAMEORIGIN" : "DENY" } }),
      ...(h["Referrer-Policy"] && { ReferrerPolicy: { Override: true, ReferrerPolicy: h["Referrer-Policy"] as "strict-origin-when-cross-origin" } }),
    },
    CustomHeadersConfig: { Quantity: custom.length, Items: custom.map(([Header, Value]) => ({ Header, Value, Override: true })) },
  };
}

export function createAws(makeClients: (env: DeployEnv) => AwsClients = sdkClients): DeployTarget {
  return {
    id: "aws",
    label: "Amazon Web Services",
    description: "S3 and CloudFront for the pages, one Lambda for checkout and forms, and a DynamoDB table. Pay per use; a small store costs a few dollars a month or less.",
    settings: [
      { key: "AWS_ACCESS_KEY_ID", label: "Access key ID", help: "IAM → Users → your Open Sell user → Security credentials → Create access key (see docs/setup.md for its permissions).", placeholder: "AKIA…", pattern: "^(AKIA|ASIA)[A-Z0-9]{12,}$", patternHint: "access key IDs start with AKIA" },
      { key: "AWS_SECRET_ACCESS_KEY", label: "Secret access key", secret: true },
      { key: "AWS_REGION", label: "Region", placeholder: "us-east-1", pattern: "^[a-z]{2}(-gov)?-[a-z]+-\\d$", patternHint: "a region looks like us-east-1" },
      { key: "AWS_PROFILE", label: "Profile (instead of a key)", help: "A profile from ~/.aws on this computer, if you'd rather not paste a key." },
    ],

    ready(env) {
      if (!(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) && !env.AWS_PROFILE)
        return { ok: false, reason: "Add your AWS access key (or profile) and region in Settings → Keys to publish to AWS" };
      return { ok: true };
    },

    async verify(env) {
      try {
        const who = await makeClients(env).sts.send(new GetCallerIdentityCommand({}));
        return { ok: true, message: `Connected to AWS account ${who.Account} in ${region(env)}.` };
      } catch (err) {
        return { ok: false, message: `AWS refused the credentials: ${(err as Error).message}` };
      }
    },

    /** The bucket, the table and the Lambda's role. */
    async setup(ctx, name) {
      const c = makeClients(ctx.env);
      const reg = region(ctx.env);
      const account: string = (await c.sts.send(new GetCallerIdentityCommand({}))).Account;
      const bucket = `${name.slice(0, 40)}-${account}`;
      try {
        await c.s3.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch (err) {
        if (!notFound(err) && (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404) throw new Error(`The S3 bucket ${bucket} exists but isn't yours, or the credentials can't reach it.`);
        ctx.log("Creating the S3 bucket…");
        await c.s3
          .send(new CreateBucketCommand({ Bucket: bucket, ...(reg !== "us-east-1" && { CreateBucketConfiguration: { LocationConstraint: reg as BucketLocationConstraint } }) }))
          .catch((e) => (already(e) ? undefined : Promise.reject(e)));
      }
      await c.s3.send(new PutPublicAccessBlockCommand({ Bucket: bucket, PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } }));

      const table = name;
      try {
        await c.dynamo.send(new DescribeTableCommand({ TableName: table }));
      } catch (err) {
        if (!notFound(err)) throw err;
        ctx.log("Creating the DynamoDB table…");
        await c.dynamo.send(
          new CreateTableCommand({
            TableName: table,
            BillingMode: "PAY_PER_REQUEST",
            AttributeDefinitions: [
              { AttributeName: "pk", AttributeType: "S" },
              { AttributeName: "sk", AttributeType: "S" },
            ],
            KeySchema: [
              { AttributeName: "pk", KeyType: "HASH" },
              { AttributeName: "sk", KeyType: "RANGE" },
            ],
          }),
        );
        await c.wait("table", table);
        await c.dynamo.send(new UpdateTimeToLiveCommand({ TableName: table, TimeToLiveSpecification: { Enabled: true, AttributeName: "expires" } }));
      }

      const role = `${name.slice(0, 50)}-lambda`;
      try {
        await c.iam.send(new GetRoleCommand({ RoleName: role }));
      } catch (err) {
        if (!notFound(err)) throw err;
        ctx.log("Creating the Lambda's role…");
        await c.iam.send(
          new CreateRoleCommand({
            RoleName: role,
            Description: "Open Sell: the store's API function",
            AssumeRolePolicyDocument: JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }] }),
          }),
        );
      }
      await c.iam.send(new AttachRolePolicyCommand({ RoleName: role, PolicyArn: BASIC_EXECUTION }));
      // Only its own table, and reading its own site's files.
      await c.iam.send(
        new PutRolePolicyCommand({
          RoleName: role,
          PolicyName: "opensell-site",
          PolicyDocument: JSON.stringify({
            Version: "2012-10-17",
            Statement: [
              { Effect: "Allow", Action: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"], Resource: `arn:aws:dynamodb:${reg}:${account}:table/${table}` },
              { Effect: "Allow", Action: ["s3:GetObject"], Resource: `arn:aws:s3:::${bucket}/*` },
            ],
          }),
        }),
      );
      return { region: reg, account, bucket, table, role };
    },

    async deploy(ctx, target, b) {
      const c = makeClients(ctx.env);
      const r = target.resources as { region: string; account: string; bucket: string; table: string; role: string };
      if (!r.bucket || !r.table || !r.role) throw new Error("This site's AWS resources aren't set up yet. Publish again to create them.");
      if (r.region !== region(ctx.env)) throw new Error(`This site lives in ${r.region}; set AWS_REGION=${r.region} in .env to publish it.`);
      const name = target.name;
      const secret = originSecret(target);

      // 1. The pages, styles, scripts and media.
      ctx.log("Uploading the site…");
      await syncBucket(c.s3, r.bucket, b.publicDir);

      // 2. The API function.
      const fn = name.slice(0, 64);
      const code = await lambdaPackage(ctx, b);
      const codeSha = createHash("sha256").update(code).digest("base64");
      let existing: { Configuration?: { CodeSha256?: string; Environment?: { Variables?: Record<string, string> } } } | null = null;
      try {
        existing = await c.lambda.send(new GetFunctionCommand({ FunctionName: fn }));
      } catch (err) {
        if (!notFound(err)) throw err;
      }
      const baseEnv = { OPENSELL_TABLE: r.table, OPENSELL_BUCKET: r.bucket, OPENSELL_ORIGIN_SECRET: secret };
      if (!existing) {
        ctx.log("Creating the API function…");
        // A new role takes a few seconds to become usable by Lambda.
        for (let attempt = 0; ; attempt++) {
          try {
            await c.lambda.send(
              new CreateFunctionCommand({
                FunctionName: fn,
                Description: "Open Sell: the store's checkout, forms, stock and assistant",
                Runtime: "nodejs24.x",
                Architectures: ["arm64"],
                Handler: "index.handler",
                Role: `arn:aws:iam::${r.account}:role/${r.role}`,
                Code: { ZipFile: code },
                MemorySize: 512,
                Timeout: 60,
                Environment: { Variables: baseEnv },
              }),
            );
            break;
          } catch (err) {
            const msg = (err as Error).message ?? "";
            if (attempt >= 10 || !/role|assume/i.test(msg)) throw err;
            await sleep(3000);
          }
        }
        await c.wait("function-active", fn);
      } else if (existing.Configuration?.CodeSha256 !== codeSha) {
        ctx.log("Updating the API function…");
        await c.lambda.send(new UpdateFunctionCodeCommand({ FunctionName: fn, ZipFile: code }));
        await c.wait("function-updated", fn);
      }

      // 3. Its public address, which only CloudFront uses (see the origin secret).
      let fnUrl: string;
      try {
        fnUrl = (await c.lambda.send(new GetFunctionUrlConfigCommand({ FunctionName: fn }))).FunctionUrl;
      } catch (err) {
        if (!notFound(err)) throw err;
        fnUrl = (await c.lambda.send(new CreateFunctionUrlConfigCommand({ FunctionName: fn, AuthType: "NONE", InvokeMode: "RESPONSE_STREAM" }))).FunctionUrl;
      }
      for (const permission of [
        { StatementId: "opensell-url", Action: "lambda:InvokeFunctionUrl", FunctionUrlAuthType: "NONE" as const },
        { StatementId: "opensell-url-invoke", Action: "lambda:InvokeFunction", InvokedViaFunctionUrl: true },
      ]) {
        await c.lambda.send(new AddPermissionCommand({ FunctionName: fn, Principal: "*", ...permission })).catch((e) => (already(e) ? undefined : Promise.reject(e)));
      }
      const fnHost = new URL(fnUrl).hostname;

      // 4. CloudFront in front of both.
      const { distributionId, domain } = await ensureDistribution(ctx, c, { name, bucket: r.bucket, region: r.region, fnHost, secret, headers: b.headers });
      await c.s3.send(
        new PutBucketPolicyCommand({
          Bucket: r.bucket,
          Policy: JSON.stringify({
            Version: "2012-10-17",
            Statement: [
              {
                Sid: "CloudFrontReadsTheSite",
                Effect: "Allow",
                Principal: { Service: "cloudfront.amazonaws.com" },
                Action: "s3:GetObject",
                Resource: `arn:aws:s3:::${r.bucket}/*`,
                Condition: { StringEquals: { "AWS:SourceArn": `arn:aws:cloudfront::${r.account}:distribution/${distributionId}` } },
              },
            ],
          }),
        }),
      );
      const url = `https://${domain}`;

      // 5. The function's settings: where it lives and what it reads (secrets are merged in by setSecrets).
      const current = existing?.Configuration?.Environment?.Variables ?? baseEnv;
      const wanted = { ...current, ...baseEnv, OPENSELL_SITE_URL: url };
      if (JSON.stringify(Object.entries(wanted).sort()) !== JSON.stringify(Object.entries(current).sort())) {
        await c.wait("function-updated", fn);
        await c.lambda.send(new UpdateFunctionConfigurationCommand({ FunctionName: fn, Environment: { Variables: wanted } }));
        await c.wait("function-updated", fn);
      }
      return { url, resources: { ...r, function: fn, distributionId, domain } };
    },

    /** Secrets live in the function's environment, which Lambda encrypts at rest. */
    async setSecrets(ctx, target, secrets) {
      const c = makeClients(ctx.env);
      const fn = (target.resources.function as string | undefined) ?? target.name.slice(0, 64);
      const config = await c.lambda.send(new GetFunctionCommand({ FunctionName: fn }));
      const Variables = { ...(config.Configuration?.Environment?.Variables ?? {}), ...secrets };
      await c.wait("function-updated", fn);
      await c.lambda.send(new UpdateFunctionConfigurationCommand({ FunctionName: fn, Environment: { Variables } }));
      await c.wait("function-updated", fn);
    },
  };
}

/** The Lambda's code package: one bundled file (the AWS SDK comes with the runtime). */
async function lambdaPackage(ctx: DeployContext, b: DeployBundle): Promise<Buffer> {
  const outfile = join(ctx.workDir, "index.mjs");
  await bundle({ entry: LAMBDA_ENTRY, outfile, options: b.options, platform: "node", external: ["@aws-sdk/*"] });
  return zip([{ name: "index.mjs", data: await readFile(outfile) }]);
}

async function ensureDistribution(
  ctx: DeployContext,
  c: AwsClients,
  o: { name: string; bucket: string; region: string; fnHost: string; secret: string; headers: HeaderRule[] },
): Promise<{ distributionId: string; domain: string }> {
  const cf = c.cloudfront;
  const label = `opensell-${o.name}`.slice(0, 64);

  // Origin access control: CloudFront signs its requests to the private bucket.
  const oacs = (await cf.send(new ListOriginAccessControlsCommand({}))).OriginAccessControlList?.Items ?? [];
  const oacId: string =
    oacs.find((x: { Name?: string }) => x.Name === label)?.Id ??
    (await cf.send(new CreateOriginAccessControlCommand({ OriginAccessControlConfig: { Name: label, Description: "Open Sell", SigningProtocol: "sigv4", SigningBehavior: "always", OriginAccessControlOriginType: "s3" } })))
      .OriginAccessControl.Id;

  // The pretty-URL router.
  let fnArn: string;
  try {
    fnArn = (await cf.send(new DescribeFunctionCommand({ Name: label, Stage: "LIVE" }))).FunctionSummary.FunctionMetadata.FunctionARN;
  } catch (err) {
    if (!notFound(err) && (err as { name?: string }).name !== "NoSuchFunctionExists") throw err;
    const created = await cf.send(new CreateCfFunctionCommand({ Name: label, FunctionConfig: { Comment: "Open Sell: pretty URLs", Runtime: "cloudfront-js-2.0" }, FunctionCode: new TextEncoder().encode(ROUTER) }));
    const published = await cf.send(new PublishFunctionCommand({ Name: label, IfMatch: created.ETag }));
    fnArn = published.FunctionSummary.FunctionMetadata.FunctionARN;
  }

  // Security headers for the pages; updated when they change (e.g. Turnstile turned on).
  const wantHeaders = headersPolicy(label, o.headers);
  const policies = (await cf.send(new ListResponseHeadersPoliciesCommand({ Type: "custom" }))).ResponseHeadersPolicyList?.Items ?? [];
  let headersId: string | undefined = policies.find((p: { ResponseHeadersPolicy?: { ResponseHeadersPolicyConfig?: { Name?: string } } }) => p.ResponseHeadersPolicy?.ResponseHeadersPolicyConfig?.Name === label)?.ResponseHeadersPolicy?.Id;
  if (!headersId) headersId = (await cf.send(new CreateResponseHeadersPolicyCommand({ ResponseHeadersPolicyConfig: wantHeaders }))).ResponseHeadersPolicy.Id as string;
  else {
    const got = await cf.send(new GetResponseHeadersPolicyConfigCommand({ Id: headersId }));
    const csp = (x: ResponseHeadersPolicyConfig | undefined) => JSON.stringify([x?.SecurityHeadersConfig?.ContentSecurityPolicy?.ContentSecurityPolicy, x?.CustomHeadersConfig?.Items?.map((i) => [i.Header, i.Value])]);
    if (csp(got.ResponseHeadersPolicyConfig) !== csp(wantHeaders)) await cf.send(new UpdateResponseHeadersPolicyCommand({ Id: headersId, IfMatch: got.ETag, ResponseHeadersPolicyConfig: wantHeaders }));
  }

  // What the API receives: the headers it reads and every query string; no cookies.
  const originPolicies = (await cf.send(new ListOriginRequestPoliciesCommand({ Type: "custom" }))).OriginRequestPolicyList?.Items ?? [];
  const originPolicyId: string =
    originPolicies.find((p: { OriginRequestPolicy?: { OriginRequestPolicyConfig?: { Name?: string } } }) => p.OriginRequestPolicy?.OriginRequestPolicyConfig?.Name === label)?.OriginRequestPolicy?.Id ??
    (
      await cf.send(
        new CreateOriginRequestPolicyCommand({
          OriginRequestPolicyConfig: {
            Name: label,
            Comment: "Open Sell: what the store's API receives",
            HeadersConfig: { HeaderBehavior: "whitelist", Headers: { Quantity: API_HEADERS.length, Items: API_HEADERS } },
            CookiesConfig: { CookieBehavior: "none" },
            QueryStringsConfig: { QueryStringBehavior: "all" },
          },
        }),
      )
    ).OriginRequestPolicy.Id;

  const comment = `Open Sell: ${o.name}`;
  const config = (callerReference: string): DistributionConfig => ({
    CallerReference: callerReference,
    Comment: comment,
    Enabled: true,
    DefaultRootObject: "index.html",
    PriceClass: "PriceClass_100",
    HttpVersion: "http2and3",
    IsIPV6Enabled: true,
    Origins: {
      Quantity: 2,
      Items: [
        { Id: "site", DomainName: `${o.bucket}.s3.${o.region}.amazonaws.com`, OriginAccessControlId: oacId, S3OriginConfig: { OriginAccessIdentity: "" } },
        {
          Id: "api",
          DomainName: o.fnHost,
          CustomOriginConfig: { HTTPPort: 80, HTTPSPort: 443, OriginProtocolPolicy: "https-only", OriginSslProtocols: { Quantity: 1, Items: ["TLSv1.2"] }, OriginReadTimeout: 60, OriginKeepaliveTimeout: 5 },
          CustomHeaders: { Quantity: 1, Items: [{ HeaderName: ORIGIN_HEADER, HeaderValue: o.secret }] },
        },
      ],
    },
    DefaultCacheBehavior: {
      TargetOriginId: "site",
      ViewerProtocolPolicy: "redirect-to-https",
      CachePolicyId: CACHING_OPTIMIZED,
      ResponseHeadersPolicyId: headersId,
      Compress: true,
      AllowedMethods: { Quantity: 2, Items: ["GET", "HEAD"], CachedMethods: { Quantity: 2, Items: ["GET", "HEAD"] } },
      FunctionAssociations: { Quantity: 1, Items: [{ EventType: "viewer-request", FunctionARN: fnArn }] },
    },
    CacheBehaviors: {
      Quantity: 1,
      Items: [
        {
          PathPattern: "/api/*",
          TargetOriginId: "api",
          ViewerProtocolPolicy: "https-only",
          CachePolicyId: CACHING_DISABLED,
          OriginRequestPolicyId: originPolicyId,
          Compress: false,
          AllowedMethods: { Quantity: 7, Items: ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"], CachedMethods: { Quantity: 2, Items: ["GET", "HEAD"] } },
        },
      ],
    },
    // A missing page is a 403 from the private bucket: show the site's own 404 page. (The API
    // never answers 403 to the store's own pages, only to refused cross-site requests.)
    CustomErrorResponses: { Quantity: 1, Items: [{ ErrorCode: 403, ResponsePagePath: "/404.html", ResponseCode: "404", ErrorCachingMinTTL: 60 }] },
  });

  let marker: string | undefined;
  let found: { Id: string; DomainName: string } | undefined;
  do {
    const list = (await cf.send(new ListDistributionsCommand({ Marker: marker }))).DistributionList;
    found = list?.Items?.find((d: { Comment?: string }) => d.Comment === comment);
    marker = list?.IsTruncated ? list.NextMarker : undefined;
  } while (!found && marker);

  if (!found) {
    ctx.log("Creating the CloudFront distribution (the address can take a few minutes to start answering)…");
    const created = (await cf.send(new CreateDistributionCommand({ DistributionConfig: config(`${label}-${Date.now()}`) }))).Distribution;
    return { distributionId: created.Id, domain: created.DomainName };
  }
  // Keep it pointing at the current function and origin secret.
  const got = await cf.send(new GetDistributionConfigCommand({ Id: found.Id }));
  const current: DistributionConfig = got.DistributionConfig;
  const api = current.Origins?.Items?.find((x) => x.Id === "api");
  const header = api?.CustomHeaders?.Items?.find((h) => h.HeaderName === ORIGIN_HEADER)?.HeaderValue;
  if (api?.DomainName !== o.fnHost || header !== o.secret || current.DefaultCacheBehavior?.ResponseHeadersPolicyId !== headersId) {
    ctx.log("Updating the CloudFront distribution…");
    await cf.send(new UpdateDistributionCommand({ Id: found.Id, IfMatch: got.ETag, DistributionConfig: config(current.CallerReference!) }));
  }
  return { distributionId: found.Id, domain: found.DomainName };
}

export const aws = createAws();
