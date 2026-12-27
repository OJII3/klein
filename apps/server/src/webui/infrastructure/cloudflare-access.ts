import { isRecord } from "@shared/kernel/type-guards";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const CLOUDFLARE_ACCESS_CERTS_PATH = "/cdn-cgi/access/certs";
const CERTIFICATE_CACHE_TTL_MS = 5 * 60 * 1_000;
const CERTIFICATE_FETCH_TIMEOUT_MS = 5_000;
const CLOCK_SKEW_MS = 30 * 1_000;
const TEAM_DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/u;

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host);
}

export interface CloudflareAccessKey {
  readonly kid?: string;
  readonly kty: string;
  readonly n: string;
  readonly e: string;
  readonly alg?: string;
}

export interface WebUiAuthorizerOptions {
  readonly cloudflareAccess: boolean;
  readonly ownerEmail?: string;
  readonly teamDomain?: string;
  readonly audience?: string;
  readonly loadAccessKeys?: (teamDomain: string) => Promise<readonly CloudflareAccessKey[]>;
  readonly now?: () => number;
}

export type WebUiRequestAuthorizer = (request: Request) => Promise<boolean>;

/**
 * Security: A loopback URL means a direct local request, which is the local
 * owner. Requests relayed by the tunnel carry Cloudflare headers even when the
 * Host was rewritten to loopback, so those and public URLs are only accepted
 * when a Cloudflare Access JWT proves the configured owner email. The email
 * header is not trusted because a request that bypasses Access can set it.
 */
export function createWebUiAuthorizer(options: WebUiAuthorizerOptions): WebUiRequestAuthorizer {
  const ownerEmail = options.ownerEmail?.trim().toLowerCase();
  const teamDomain = normalizeTeamDomain(options.teamDomain);
  const audience = options.audience?.trim();
  const now = options.now ?? Date.now;
  const loadKeys =
    options.loadAccessKeys ?? ((domain: string) => fetchCloudflareAccessKeys(domain));
  let cached:
    { readonly keys: readonly CloudflareAccessKey[]; readonly expiresAt: number } | undefined;
  let pending: Promise<readonly CloudflareAccessKey[]> | undefined;

  const getKeys = async (refresh: boolean): Promise<readonly CloudflareAccessKey[]> => {
    if (!refresh && cached !== undefined && cached.expiresAt > now()) return cached.keys;
    if (!refresh && pending !== undefined) return pending;
    if (teamDomain === undefined) {
      throw new Error("Cloudflare Access team domain is not configured");
    }
    const request = loadKeys(teamDomain);
    pending = request;
    try {
      const keys = await request;
      if (pending === request) {
        cached = { keys, expiresAt: now() + CERTIFICATE_CACHE_TTL_MS };
      }
      return keys;
    } finally {
      if (pending === request) pending = undefined;
    }
  };

  return async (request) => {
    try {
      const loopback = isLoopbackHost(new URL(request.url).hostname);
      if (loopback && request.headers.get("cf-connecting-ip") === null) return true;
    } catch {
      return false;
    }
    if (
      !options.cloudflareAccess ||
      ownerEmail === undefined ||
      teamDomain === undefined ||
      audience === undefined
    ) {
      return false;
    }
    const token = request.headers.get("cf-access-jwt-assertion");
    if (token === null || token.trim().length === 0) return false;
    try {
      return await verifyAccessJwt(token.trim(), {
        ownerEmail,
        teamDomain,
        audience,
        getKeys,
        now,
      });
    } catch {
      // Security: fail closed when a certificate cannot be fetched or a token is malformed.
      return false;
    }
  };
}

interface AccessJwtVerificationContext {
  readonly ownerEmail: string;
  readonly teamDomain: string;
  readonly audience: string;
  readonly getKeys: (refresh: boolean) => Promise<readonly CloudflareAccessKey[]>;
  readonly now: () => number;
}

async function verifyAccessJwt(
  token: string,
  context: AccessJwtVerificationContext,
): Promise<boolean> {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  if (!encodedHeader || !encodedPayload || !encodedSignature) return false;

  const header = decodeJsonObject(encodedHeader);
  const payload = decodeJsonObject(encodedPayload);
  if (header === undefined || payload === undefined) return false;
  if (header.alg !== "RS256") return false;
  const kid = typeof header.kid === "string" ? header.kid : undefined;

  const signature = decodeBase64Url(encodedSignature);
  if (signature === undefined) return false;

  let key = selectAccessKey(await context.getKeys(false), kid);
  if (key === undefined) key = selectAccessKey(await context.getKeys(true), kid);
  if (key === undefined) return false;

  const importedKey = await crypto.subtle.importKey(
    "jwk",
    { kty: key.kty, n: key.n, e: key.e, alg: "RS256" },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    importedKey,
    signature,
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
  );
  if (!verified) return false;

  if (payload.iss !== `https://${context.teamDomain}`) return false;
  if (!matchesAudience(payload.aud, context.audience)) return false;
  const nowMs = context.now();
  if (typeof payload.exp !== "number" || payload.exp * 1_000 <= nowMs - CLOCK_SKEW_MS) {
    return false;
  }
  if (typeof payload.nbf === "number" && payload.nbf * 1_000 > nowMs + CLOCK_SKEW_MS) {
    return false;
  }
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : undefined;
  return email !== undefined && email === context.ownerEmail;
}

function selectAccessKey(
  keys: readonly CloudflareAccessKey[],
  kid: string | undefined,
): CloudflareAccessKey | undefined {
  if (kid === undefined) return keys.length === 1 ? keys[0] : undefined;
  return keys.find((key) => key.kid === kid);
}

function matchesAudience(value: unknown, expected: string): boolean {
  if (typeof value === "string") return value === expected;
  return Array.isArray(value) && value.some((entry) => entry === expected);
}

function decodeJsonObject(segment: string): Record<string, unknown> | undefined {
  const bytes = decodeBase64Url(segment);
  if (bytes === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function decodeBase64Url(segment: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]+$/u.test(segment)) return undefined;
  try {
    return Uint8Array.from(Buffer.from(segment, "base64url"));
  } catch {
    return undefined;
  }
}

function normalizeTeamDomain(value: string | undefined): string | undefined {
  const normalized = value
    ?.trim()
    .replace(/^https?:\/\//iu, "")
    .replace(/\/+$/u, "")
    .toLowerCase();
  if (normalized === undefined || !TEAM_DOMAIN_PATTERN.test(normalized)) return undefined;
  return normalized;
}

export interface CloudflareAccessKeyFetchOptions {
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

/**
 * Security: the certificate request must abort on a stalled network so the
 * authorizer fails closed instead of holding requests open indefinitely.
 */
export async function fetchCloudflareAccessKeys(
  teamDomain: string,
  options: CloudflareAccessKeyFetchOptions = {},
): Promise<readonly CloudflareAccessKey[]> {
  const fetchImpl = options.fetch ?? fetch;
  const response = await fetchImpl(`https://${teamDomain}${CLOUDFLARE_ACCESS_CERTS_PATH}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(options.timeoutMs ?? CERTIFICATE_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Cloudflare Access certificate request failed with status ${response.status}`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.keys)) {
    throw new Error("Cloudflare Access certificate response is invalid");
  }
  return body.keys.flatMap((key) => (isCloudflareAccessKey(key) ? [key] : []));
}

function isCloudflareAccessKey(value: unknown): value is CloudflareAccessKey {
  return (
    isRecord(value) &&
    typeof value.kty === "string" &&
    typeof value.n === "string" &&
    typeof value.e === "string" &&
    (value.kid === undefined || typeof value.kid === "string") &&
    (value.alg === undefined || typeof value.alg === "string")
  );
}
