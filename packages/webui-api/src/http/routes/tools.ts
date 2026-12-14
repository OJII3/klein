import { Elysia } from "elysia";

import type { ToolUsageReader } from "../../ports";
import { WebUiBadRequestError } from "../errors";
import { ErrorBodySchema, ToolUsageQuerySchema, ToolUsageReportSchema } from "../schemas";

export function createToolRoutes(dependencies: { readonly toolUsage: ToolUsageReader }) {
  return new Elysia({ name: "klein-webui-tools", prefix: "/api" }).get(
    "/tools",
    async ({ query }) =>
      dependencies.toolUsage.read({
        days: requireInteger(query.days, "days", 1, 365),
        scope: query.scope,
        tzOffsetMinutes: requireInteger(query.tzOffsetMinutes, "tzOffsetMinutes", -720, 840),
      }),
    {
      query: ToolUsageQuerySchema,
      response: { 200: ToolUsageReportSchema, 400: ErrorBodySchema, 401: ErrorBodySchema },
    },
  );
}

function requireInteger(
  value: number | undefined,
  name: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new WebUiBadRequestError(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}
