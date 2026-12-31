import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, type JsonWebKey } from "node:crypto";

/**
 * Keys and signatures for apps (docs/apps.md → Security): each install has its own Ed25519 key
 * pair, signs a short-lived assertion for every call, and keeps its private key encrypted at rest.
 */

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export interface InstallKeys {
  publicJwk: JsonWebKey; // sent to the app in the install handshake
  privatePem: string;
}

export function generateInstallKeys(): InstallKeys {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { publicJwk: publicKey.export({ format: "jwk" }), privatePem: privateKey.export({ format: "pem", type: "pkcs8" }).toString() };
}

/** A compact JWT signed with EdDSA. */
export function signJwt(privatePem: string, payload: Record<string, unknown>, kid?: string): string {
  const header = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT", ...(kid ? { kid } : {}) }));
  const body = b64url(JSON.stringify(payload));
  const sig = sign(null, Buffer.from(`${header}.${body}`), createPrivateKey(privatePem));
  return `${header}.${body}.${b64url(sig)}`;
}

/** Verifies an EdDSA JWT against a public JWK and returns its payload, or null. (Apps do this; Open Sell uses it in tests.) */
export function verifyJwt(token: string, publicJwk: JsonWebKey): Record<string, unknown> | null {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) return null;
  try {
    if (JSON.parse(Buffer.from(h, "base64url").toString()).alg !== "EdDSA") return null;
    const ok = verify(null, Buffer.from(`${h}.${p}`), createPublicKey({ key: publicJwk, format: "jwk" }), Buffer.from(s, "base64url"));
    return ok ? JSON.parse(Buffer.from(p, "base64url").toString()) : null;
  } catch {
    return null;
  }
}

/** RFC 7638 thumbprint of an OKP key, used to pin a publisher's signing key. */
export function jwkThumbprint(jwk: JsonWebKey): string {
  return createHash("sha256").update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x })).digest("base64url");
}

/**
 * Checks a detached JWS (`header..signature`, RFC 7515 appendix F) over `payload` with one of the
 * keys in a JWKS. Returns the matching key's thumbprint, or null. Only Ed25519 (EdDSA) is accepted.
 */
export function verifyDetached(jws: string, payload: string, jwks: { keys?: JsonWebKey[] }): string | null {
  const [h, empty, s] = jws.split(".");
  if (!h || empty !== "" || !s) return null;
  let header: { alg?: string; kid?: string };
  try {
    header = JSON.parse(Buffer.from(h, "base64url").toString());
  } catch {
    return null;
  }
  if (header.alg !== "EdDSA") return null;
  const signed = Buffer.from(`${h}.${b64url(payload)}`);
  for (const jwk of jwks.keys ?? []) {
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519") continue;
    if (header.kid && jwk.kid && jwk.kid !== header.kid) continue;
    try {
      if (verify(null, signed, createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(s, "base64url"))) return jwkThumbprint(jwk);
    } catch {
      // a malformed key: try the next
    }
  }
  return null;
}

/** Signs `payload` as a detached JWS (for publishers and tests). */
export function signDetached(privatePem: string, payload: string, kid?: string): string {
  const h = b64url(JSON.stringify({ alg: "EdDSA", ...(kid ? { kid } : {}) }));
  return `${h}..${b64url(sign(null, Buffer.from(`${h}.${b64url(payload)}`), createPrivateKey(privatePem)))}`;
}

/** AES-256-GCM with a 32-byte master key: "v1.<iv>.<tag>.<ciphertext>". */
export function encrypt(masterKey: Buffer, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", masterKey, iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", b64url(iv), b64url(c.getAuthTag()), b64url(data)].join(".");
}

export function decrypt(masterKey: Buffer, sealed: string): string {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Unreadable app key");
  const d = createDecipheriv("aes-256-gcm", masterKey, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

/** A per-app site id, so two apps can't tell they're on the same store. It proves nothing alone. */
export const pairwiseId = (masterKey: Buffer, appId: string) => createHmac("sha256", masterKey).update(`site:${appId}`).digest("base64url").slice(0, 32);
