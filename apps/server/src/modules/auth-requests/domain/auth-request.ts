import type { AccessScope } from "@shared/access";

export const AUTH_REQUEST_SERVICE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/u;

export const AUTH_REQUEST_DEFAULT_TTL_MINUTES = 15;
export const AUTH_REQUEST_MAX_TTL_MINUTES = 60;

/** External: Discord rejects link-button URLs longer than 512 characters. */
export const AUTH_REQUEST_URL_MAX_LENGTH = 512;
export const AUTH_REQUEST_CODE_MAX_LENGTH = 64;
export const AUTH_REQUEST_LABEL_MAX_LENGTH = 80;
export const AUTH_REQUEST_REASON_MAX_LENGTH = 1_500;

/**
 * Why: a browser step only the user can perform, such as an OAuth device flow.
 * Nothing here is a credential; the link and code travel by direct message so
 * they never appear in the conversation channel.
 */
export interface AuthRequest {
  readonly requestId: string;
  readonly userId: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly workerId: string;
  readonly service: string;
  readonly label: string;
  readonly reason: string;
  readonly url: string;
  readonly code?: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  /** Why: recorded after sending so the outcome can edit the same message. */
  readonly dmChannelId?: string;
  readonly dmMessageId?: string;
}

export interface AuthRequestDraft {
  readonly userId: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly workerId: string;
  readonly service: string;
  readonly label: string;
  readonly reason: string;
  readonly url: string;
  readonly code?: string;
  readonly expiresInMinutes?: number;
}

export function isAuthRequestExpired(request: AuthRequest, now = Date.now()): boolean {
  const expiresAt = Date.parse(request.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= now;
}

/** Why: a link button is a click target, so only https destinations are acceptable. */
export function validateAuthRequestUrl(url: string): string | undefined {
  if (url.length > AUTH_REQUEST_URL_MAX_LENGTH) {
    return `The URL must be at most ${AUTH_REQUEST_URL_MAX_LENGTH} characters.`;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "The URL must be an absolute URL.";
  }
  if (parsed.protocol !== "https:") return "The URL must use https://.";
  if (parsed.hostname.length === 0) return "The URL must include a host.";
  return undefined;
}

export function normalizeAuthRequestCode(code: string): string | undefined {
  const normalized = code.replaceAll(/\s+/gu, "").trim();
  return normalized.length === 0 ? undefined : normalized;
}

export function validateAuthRequestDraft(draft: AuthRequestDraft): string | undefined {
  if (!AUTH_REQUEST_SERVICE_PATTERN.test(draft.service)) {
    return "The service must be 1 to 32 characters of lowercase letters, digits, hyphens, or underscores.";
  }
  const label = draft.label.trim();
  if (label.length === 0 || label.length > AUTH_REQUEST_LABEL_MAX_LENGTH) {
    return `The label must be 1 to ${AUTH_REQUEST_LABEL_MAX_LENGTH} characters.`;
  }
  const reason = draft.reason.trim();
  if (reason.length === 0 || reason.length > AUTH_REQUEST_REASON_MAX_LENGTH) {
    return `The reason must be 1 to ${AUTH_REQUEST_REASON_MAX_LENGTH} characters.`;
  }
  const urlProblem = validateAuthRequestUrl(draft.url);
  if (urlProblem) return urlProblem;
  if (draft.code !== undefined && draft.code.trim().length > AUTH_REQUEST_CODE_MAX_LENGTH) {
    return `The code must be at most ${AUTH_REQUEST_CODE_MAX_LENGTH} characters.`;
  }
  const minutes = draft.expiresInMinutes ?? AUTH_REQUEST_DEFAULT_TTL_MINUTES;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > AUTH_REQUEST_MAX_TTL_MINUTES) {
    return `The expiry must be 1 to ${AUTH_REQUEST_MAX_TTL_MINUTES} minutes.`;
  }
  return undefined;
}
