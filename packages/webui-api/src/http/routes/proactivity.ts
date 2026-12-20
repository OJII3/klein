import { Elysia } from "elysia";

import type { ProactivityReader } from "../../ports";
import { ErrorResponseSchema, ProactivityReportSchema } from "../schemas";

export function createProactivityRoutes(dependencies: {
  readonly proactivity?: ProactivityReader;
}) {
  return new Elysia({ name: "klein-webui-proactivity", prefix: "/api" }).get(
    "/proactivity",
    async () => {
      if (!dependencies.proactivity) {
        return {
          enabled: false,
          signals: [],
          signalsTruncated: false,
          followUps: [],
          goals: [],
          preferences: [],
        };
      }
      return { enabled: true, ...(await dependencies.proactivity.read()) };
    },
    { response: { 200: ProactivityReportSchema, 401: ErrorResponseSchema } },
  );
}
