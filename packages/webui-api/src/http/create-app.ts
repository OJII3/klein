import { Elysia } from "elysia";

import type { WebUiAppOptions, WebUiDependencies } from "../dependencies";
import { WebUiHttpError, WebUiUnauthorizedError } from "./errors";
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

export function createWebUiApp(dependencies: WebUiDependencies, options: WebUiAppOptions = {}) {
  return new Elysia({ name: "klein-webui" })
    .onRequest(async ({ request }) => {
      if (!options.authorizeRequest) return;
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith("/api/")) return;
      if (await options.authorizeRequest(request)) return;
      throw new WebUiUnauthorizedError();
    })
    .onError(({ code, error, request, set }) => {
      if (error instanceof WebUiHttpError) {
        set.status = error.status;
        return { error: error.message };
      }
      if (code === "VALIDATION" && !isResponseValidationError(error)) {
        set.status = 422;
        return { error: validationMessage(error) };
      }
      if (code === "PARSE") {
        set.status = 400;
        return { error: "Invalid request body" };
      }
      if (code === "NOT_FOUND") {
        set.status = 404;
        return { error: "Not found" };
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
      return { error: "Internal server error" };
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
