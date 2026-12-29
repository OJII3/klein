import { Elysia } from "elysia";

import type { ViewerSessionReader } from "../../ports";
import { webUiErrorResponse } from "../errors";
import {
  SessionDetailResponseSchema,
  SessionParamsSchema,
  SessionQuerySchema,
  SessionsResponseSchema,
  WebUiErrorResponseMap,
} from "../schemas";

export function createSessionRoutes(dependencies: { readonly piSessions: ViewerSessionReader }) {
  return new Elysia({ name: "klein-webui-sessions", prefix: "/api" })
    .get(
      "/sessions",
      {
        query: SessionQuerySchema,
        response: { 200: SessionsResponseSchema, ...WebUiErrorResponseMap },
      },
      async ({ query }) => dependencies.piSessions.list(query),
    )
    .get(
      "/sessions/:sessionId",
      {
        params: SessionParamsSchema,
        query: SessionQuerySchema,
        response: { 200: SessionDetailResponseSchema, ...WebUiErrorResponseMap },
      },
      async ({ params, query, status }) => {
        const detail = await dependencies.piSessions.get(params.sessionId, query);
        if (!detail) {
          return status(404, webUiErrorResponse(404, "not_found", "Session not found"));
        }
        return detail;
      },
    );
}
