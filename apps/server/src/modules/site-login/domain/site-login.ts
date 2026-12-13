export type Sha1HashFunction = (data: Uint8Array) => Uint8Array;

export const SITE_LOGIN_SERVICE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/u;

export const SITE_LOGIN_SECRET_FIELDS = {
  loginUrl: "loginUrl",
  verifyUrl: "verifyUrl",
  username: "username",
  password: "password",
  totpSecret: "totpSecret",
} as const;

export const SITE_LOGIN_SECRET_REQUIRED_FIELDS = [
  SITE_LOGIN_SECRET_FIELDS.loginUrl,
  SITE_LOGIN_SECRET_FIELDS.username,
  SITE_LOGIN_SECRET_FIELDS.password,
] as const;

export const SITE_LOGIN_TOTP_DIGITS = 6;
export const SITE_LOGIN_TOTP_PERIOD_SECONDS = 30;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export type SiteSessionExpiredReason = "login-page" | "http-401" | "http-403" | "missing-session";

export type SiteLoginFailureReason =
  | "browser-unavailable"
  | "login-form-not-found"
  | "login-rejected"
  | "totp-required"
  | "invalid-credentials";

export interface SiteSessionCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly expires?: number;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: "Strict" | "Lax" | "None";
}

export interface SiteSession {
  readonly cookies: readonly SiteSessionCookie[];
  readonly capturedAt: string;
  readonly verifiedUrl: string;
  readonly title: string;
}

export type SiteLoginState =
  | { readonly kind: "never-verified" }
  | {
      readonly kind: "verified";
      readonly verifiedAt: string;
      readonly session: SiteSession;
    }
  | {
      readonly kind: "expired";
      readonly expiredAt: string;
      readonly reason: SiteSessionExpiredReason;
    }
  | {
      readonly kind: "failed";
      readonly failedAt: string;
      readonly reason: SiteLoginFailureReason;
    };

export interface SiteLoginCredentials {
  readonly username: string;
  readonly password: string;
  readonly totpSecret?: string;
}

export interface SiteLoginApproval {
  readonly kind: "owner-supplied-credentials";
  readonly approvedAt: string;
}

export interface SiteLogin {
  readonly service: string;
  readonly loginUrl: string;
  readonly verifyUrl?: string;
  readonly credentials: SiteLoginCredentials;
  readonly credentialsUpdatedAt: string;
  readonly approval: SiteLoginApproval;
  readonly state: SiteLoginState;
  readonly lastVerifiedAt?: string;
  readonly updatedAt: string;
}

export interface SiteLoginSecretSnapshot {
  readonly values: Readonly<Record<string, string>>;
  readonly updatedAt: string;
}

export type SiteLoginOutcome =
  | {
      readonly kind: "authenticated";
      readonly service: string;
      readonly url: string;
      readonly title: string;
      readonly reusedSession: boolean;
    }
  | { readonly kind: "approval-required"; readonly service: string }
  | {
      readonly kind: "failed";
      readonly service: string;
      readonly reason: SiteLoginFailureReason;
      readonly url?: string;
      readonly title?: string;
    };

export function isSiteLoginService(service: string): boolean {
  return SITE_LOGIN_SERVICE_PATTERN.test(service);
}

export function isSiteLoginSecretFields(fields: readonly { readonly key: string }[]): boolean {
  const keys = new Set(fields.map((field) => field.key));
  return SITE_LOGIN_SECRET_REQUIRED_FIELDS.every((key) => keys.has(key));
}

export function isSiteLoginUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0 &&
      parsed.username.length === 0 &&
      parsed.password.length === 0
    );
  } catch {
    return false;
  }
}

export function siteLoginFromSecret(
  service: string,
  secret: SiteLoginSecretSnapshot,
  now: Date,
): SiteLogin | undefined {
  if (!isSiteLoginService(service)) return undefined;

  const loginUrl = secret.values[SITE_LOGIN_SECRET_FIELDS.loginUrl];
  const username = secret.values[SITE_LOGIN_SECRET_FIELDS.username];
  const password = secret.values[SITE_LOGIN_SECRET_FIELDS.password];
  if (!loginUrl || !isSiteLoginUrl(loginUrl)) return undefined;
  if (!username || username.length > 500) return undefined;
  if (!password || password.length > 2_000) return undefined;

  const verifyUrl = secret.values[SITE_LOGIN_SECRET_FIELDS.verifyUrl];
  if (verifyUrl !== undefined && !isSiteLoginUrl(verifyUrl)) return undefined;

  const totpSecret = secret.values[SITE_LOGIN_SECRET_FIELDS.totpSecret];
  if (totpSecret !== undefined) {
    try {
      decodeBase32(totpSecret);
    } catch {
      return undefined;
    }
  }

  return {
    service,
    loginUrl,
    ...(verifyUrl ? { verifyUrl } : {}),
    credentials: {
      username,
      password,
      ...(totpSecret ? { totpSecret } : {}),
    },
    credentialsUpdatedAt: secret.updatedAt,
    approval: { kind: "owner-supplied-credentials", approvedAt: secret.updatedAt },
    state: { kind: "never-verified" },
    updatedAt: now.toISOString(),
  };
}

export function generateTotp(
  secret: string,
  at: Date,
  hashSha1: Sha1HashFunction,
  digits = SITE_LOGIN_TOTP_DIGITS,
  periodSeconds = SITE_LOGIN_TOTP_PERIOD_SECONDS,
): string {
  if (!Number.isInteger(digits) || digits < 6 || digits > 8) {
    throw new Error("TOTP digits must be between 6 and 8.");
  }
  if (!Number.isInteger(periodSeconds) || periodSeconds < 1) {
    throw new Error("The TOTP period must be a positive integer.");
  }

  const counter = Math.floor(at.getTime() / 1_000 / periodSeconds);
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter));

  const digest = hmacSha1(decodeBase32(secret), message, hashSha1);
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const truncated =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(truncated % 10 ** digits).padStart(digits, "0");
}

function decodeBase32(secret: string): Uint8Array {
  const normalized = secret.replaceAll(/\s+/gu, "").replaceAll("=", "").toUpperCase();
  if (normalized.length === 0) throw new Error("The TOTP secret is empty.");

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const character of normalized) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index === -1) throw new Error("The TOTP secret is not valid base32.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bytes.length === 0) throw new Error("The TOTP secret is empty.");
  return Uint8Array.from(bytes);
}

function hmacSha1(key: Uint8Array, message: Uint8Array, hashSha1: Sha1HashFunction): Uint8Array {
  const blockSize = 64;
  const keyBlock = new Uint8Array(blockSize);
  keyBlock.set(key.length > blockSize ? hashSha1(key) : key);

  const innerPadded = new Uint8Array(blockSize + message.length);
  for (let index = 0; index < blockSize; index += 1) {
    innerPadded[index] = (keyBlock[index] ?? 0) ^ 0x36;
  }
  innerPadded.set(message, blockSize);
  const innerDigest = hashSha1(innerPadded);

  const outerPadded = new Uint8Array(blockSize + innerDigest.length);
  for (let index = 0; index < blockSize; index += 1) {
    outerPadded[index] = (keyBlock[index] ?? 0) ^ 0x5c;
  }
  outerPadded.set(innerDigest, blockSize);
  return hashSha1(outerPadded);
}
