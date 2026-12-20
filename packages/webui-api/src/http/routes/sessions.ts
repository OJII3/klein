import { Elysia } from "elysia";

import type { ViewerSessionReader } from "../../ports";
import { WebUiNotFoundError } from "../errors";
import {
  ErrorResponseSchema,
  SessionDetailResponseSchema,
  SessionParamsSchema,
  SessionQuerySchema,
  SessionsResponseSchema,
} from "../schemas";

export function createSessionRoutes(dependencies: { readonly piSessions: ViewerSessionReader }) {
  return new Elysia({ name: "klein-webui-sessions", prefix: "/api" })
    .get("/sessions", async ({ query }) => dependencies.piSessions.list(query), {
      query: SessionQuerySchema,
      response: {
        200: SessionsResponseSchema,
        400: ErrorResponseSchema,
        401: ErrorResponseSchema,
        422: ErrorResponseSchema,
      },
    })
    .get(
      "/sessions/:sessionId",
      async ({ params, query }) => {
        const detail = await dependencies.piSessions.get(params.sessionId, query);
        if (!detail) throw new WebUiNotFoundError("Session not found");
        return detail;
      },
      {
        params: SessionParamsSchema,
        query: SessionQuerySchema,
        response: {
          200: SessionDetailResponseSchema,
          400: ErrorResponseSchema,
          401: ErrorResponseSchema,
          404: ErrorResponseSchema,
          422: ErrorResponseSchema,
        },
      },
    );
}
