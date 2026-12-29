import { Elysia } from "elysia";

import type { ProactivityReader } from "../../ports";
import { ProactivityReportSchema, WebUiErrorResponseMap } from "../schemas";

export function createProactivityRoutes(dependencies: {
  readonly proactivity?: ProactivityReader;
}) {
  return new Elysia({ name: "klein-webui-proactivity", prefix: "/api" }).get(
    "/proactivity",
    { response: { 200: ProactivityReportSchema, ...WebUiErrorResponseMap } },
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
  );
}
