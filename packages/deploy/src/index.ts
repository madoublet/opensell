import { aws } from "./aws/target.ts";
import { cloudflare } from "./cloudflare/target.ts";
import type { DeployTarget } from "./types.ts";

export type { DeployBundle, DeployContext, DeployEnv, DeploySetting, DeployTarget, HeaderRule, PublishTarget } from "./types.ts";
export { backendVersion, cacheControl, contentType, csp, securityHeaders, siteHeaders, slugName } from "./common.ts";

/**
 * Every place Open Sell can publish to. Adding one: write a DeployTarget (and its backend
 * adapter), then list it here. See docs/deploy-targets.md.
 */
export const DEPLOY_TARGETS: DeployTarget[] = [cloudflare, aws];

export function deployTarget(id: string): DeployTarget {
  const t = DEPLOY_TARGETS.find((x) => x.id === id);
  if (!t) throw new Error(`Open Sell doesn't know how to publish to "${id}". Known: ${DEPLOY_TARGETS.map((x) => x.id).join(", ")}`);
  return t;
}
