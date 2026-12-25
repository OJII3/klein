import { Elysia } from "elysia";

import type { WebUiAppOptions, WebUiDependencies } from "../dependencies";
import { WebUiForbiddenError, WebUiHttpError, WebUiUnauthorizedError } from "./errors";
import type { ErrorResponse } from "./schemas";
import { createDiscoveryRoutes } from "./routes/discovery";
import { createHealthRoutes } from "./routes/health";
import { createLocationRoutes } from "./routes/location";
import { createLogRoutes } from "./routes/logs";
import { createMemoryRoutes } from "./routes/memory";
import { createProactivityRoutes } from "./routes/proactivity";
import { createSessionRoutes } from "./routes/sessions";
import { createSkillRoutes } from "./routes/skills";
import { createToolRoutes } from "./routes/tools";

export type WebUiApp = ReturnType<typeof createWebUiApp>;

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"]);
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/**
 * Security: The Web UI ships an inline bootstrap script and loads Google Fonts,
 * so the policy allows those exact sources while forbidding embedding and
 * cross-site connections.
 */
const SECURITY_HEADERS = {
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; "),
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(self)",
} as const;

export function createWebUiApp(dependencies: WebUiDependencies, options: WebUiAppOptions = {}) {
  const allowedHosts = new Set((options.allowedHosts ?? []).map((host) => normalizeHostname(host)));
  return new Elysia({ name: "klein-webui" })
    .onRequest(async ({ request }) => {
      const url = new URL(request.url);
      if (!url.pathname.startsWith("/api/")) return;
      if (options.authorizeRequest && !(await options.authorizeRequest(request))) {
        throw new WebUiUnauthorizedError();
      }
      const hostname = requestHostname(request, url);
      if (!isAllowedHostname(hostname, allowedHosts)) {
        throw new WebUiForbiddenError("Host is not allowed");
      }
      if (UNSAFE_METHODS.has(request.method.toUpperCase())) {
        assertSameOrigin(request, url, allowedHosts);
      }
    })
    .onAfterHandle(({ set }) => {
      Object.assign(set.headers, SECURITY_HEADERS);
    })
    .onError(({ code, error, request, set }): ErrorResponse => {
      Object.assign(set.headers, SECURITY_HEADERS);
      if (error instanceof WebUiHttpError) {
        set.status = error.status;
        return { status: error.status, code: error.code, message: error.message };
      }
      if (code === "VALIDATION" && !isResponseValidationError(error)) {
        set.status = 422;
        return { status: 422, code: "validation_failed", message: validationMessage(error) };
      }
      if (code === "PARSE") {
        set.status = 400;
        return { status: 400, code: "invalid_body", message: "Invalid request body" };
      }
      if (code === "NOT_FOUND") {
        set.status = 404;
        return { status: 404, code: "not_found", message: "Not found" };
      }
      dependencies.logger?.error(
        {
          err: error,
          event: "webui_request_failed",
          method: request.method,
          path: requestPath(request),
        },
        "Web UI request failed",
      );
      set.status = 500;
      return { status: 500, code: "internal_error", message: "Internal server error" };
    })
    .use(createHealthRoutes(dependencies))
    .use(createDiscoveryRoutes(dependencies))
    .use(createToolRoutes(dependencies))
    .use(createSkillRoutes(dependencies))
    .use(createProactivityRoutes(dependencies))
    .use(createLocationRoutes(dependencies))
    .use(createLogRoutes(dependencies))
    .use(createSessionRoutes(dependencies))
    .use(createMemoryRoutes(dependencies));
}

function isResponseValidationError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    (error as { type?: unknown }).type === "response"
  );
}

function validationMessage(error: unknown): string {
  if (typeof error !== "object" || error === null) return "Validation failed";
  const candidate =
    "summary" in error && typeof error.summary === "string"
      ? error.summary
      : "message" in error && typeof error.message === "string"
        ? error.message
        : undefined;
  if (!candidate) return "Validation failed";
  try {
    const parsed: unknown = JSON.parse(candidate);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "summary" in parsed &&
      typeof parsed.summary === "string" &&
      parsed.summary.length > 0
    ) {
      return parsed.summary;
    }
  } catch {
    return candidate;
  }
  return "Validation failed";
}

function requestPath(request: Request): string {
  try {
    return new URL(request.url).pathname;
  } catch {
    return request.url;
  }
}

function normalizeHostname(hostname: string): string {
  return hostname
    .trim()
    .toLowerCase()
    .replaceAll(/^\[|\]$/gu, "")
    .replace(/\.$/u, "");
}

function requestHostname(request: Request, url: URL): string {
  const hostHeader = request.headers.get("host");
  const hostname = hostHeader === null ? undefined : hostnameFromHostHeader(hostHeader);
  return normalizeHostname(hostname ?? url.hostname);
}

function hostnameFromHostHeader(header: string): string | undefined {
  const value = header.trim().toLowerCase();
  if (value.length === 0) return undefined;
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    return end < 0 ? undefined : value.slice(0, end + 1);
  }
  const colon = value.indexOf(":");
  if (colon < 0 || value.indexOf(":", colon + 1) >= 0) return value;
  return value.slice(0, colon);
}

function isAllowedHostname(hostname: string, allowedHosts: ReadonlySet<string>): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname) || allowedHosts.has(hostname);
}

function assertSameOrigin(request: Request, url: URL, allowedHosts: ReadonlySet<string>): void {
  const origin = request.headers.get("origin");
  if (origin === null || origin === "null") {
    throw new WebUiForbiddenError("Origin is required for state-changing requests");
  }
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    throw new WebUiForbiddenError("Origin is not allowed");
  }
  if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
    throw new WebUiForbiddenError("Origin is not allowed");
  }
  const originHostname = normalizeHostname(originUrl.hostname);
  if (!isAllowedHostname(originHostname, allowedHosts)) {
    throw new WebUiForbiddenError("Origin is not allowed");
  }
  const sameHost = originUrl.host.toLowerCase() === url.host.toLowerCase();
  const proxiedFromAllowedHost =
    LOOPBACK_HOSTNAMES.has(normalizeHostname(url.hostname)) && allowedHosts.has(originHostname);
  if (!sameHost && !proxiedFromAllowedHost) {
    throw new WebUiForbiddenError("Origin is not allowed");
  }
}
