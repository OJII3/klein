import { Elysia } from "elysia";

import type { ViewerLogReader } from "../../ports";
import { ErrorResponseSchema, LogsQuerySchema, LogsResponseSchema } from "../schemas";

export function createLogRoutes(dependencies: { readonly pinoLogs: ViewerLogReader }) {
  return new Elysia({ name: "klein-webui-logs", prefix: "/api" }).get(
    "/logs",
    async ({ query }) => dependencies.pinoLogs.list(query),
    {
      query: LogsQuerySchema,
      response: {
        200: LogsResponseSchema,
        400: ErrorResponseSchema,
        401: ErrorResponseSchema,
        422: ErrorResponseSchema,
      },
    },
  );
}
