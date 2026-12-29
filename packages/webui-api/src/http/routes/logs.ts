import { Elysia } from "elysia";

import type { ViewerLogReader } from "../../ports";
import { LogsQuerySchema, LogsResponseSchema, WebUiErrorResponseMap } from "../schemas";

export function createLogRoutes(dependencies: { readonly pinoLogs: ViewerLogReader }) {
  return new Elysia({ name: "klein-webui-logs", prefix: "/api" }).get(
    "/logs",
    {
      query: LogsQuerySchema,
      response: { 200: LogsResponseSchema, ...WebUiErrorResponseMap },
    },
    async ({ query }) => dependencies.pinoLogs.list(query),
  );
}
