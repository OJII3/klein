import { Elysia } from "elysia";

import type { ToolUsageReader } from "../../ports";
import { webUiErrorResponse } from "../errors";
import { ToolUsageQuerySchema, ToolUsageReportSchema, WebUiErrorResponseMap } from "../schemas";

export function createToolRoutes(dependencies: { readonly toolUsage: ToolUsageReader }) {
  return new Elysia({ name: "klein-webui-tools", prefix: "/api" }).get(
    "/tools",
    {
      query: ToolUsageQuerySchema,
      response: { 200: ToolUsageReportSchema, ...WebUiErrorResponseMap },
    },
    async ({ query, status }) => {
      const daysError = integerValidationMessage(query.days, "days", 1, 365);
      if (daysError) {
        return status(422, webUiErrorResponse(422, "validation_failed", daysError));
      }
      const tzOffsetMinutesError = integerValidationMessage(
        query.tzOffsetMinutes,
        "tzOffsetMinutes",
        -720,
        840,
      );
      if (tzOffsetMinutesError) {
        return status(422, webUiErrorResponse(422, "validation_failed", tzOffsetMinutesError));
      }
      return dependencies.toolUsage.read({
        days: query.days,
        scope: query.scope,
        tzOffsetMinutes: query.tzOffsetMinutes,
      });
    },
  );
}

function integerValidationMessage(
  value: number | undefined,
  name: string,
  min: number,
  max: number,
): string | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < min || value > max) {
    return `${name} must be an integer between ${min} and ${max}`;
  }
  return undefined;
}
