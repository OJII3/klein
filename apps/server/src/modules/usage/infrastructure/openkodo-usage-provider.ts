import ky from "ky";
import { Check, Errors } from "typebox/value";
import { Type } from "typebox";

import type { MonthlyUsageLimit } from "../domain/monthly-usage-limit";
import type { UsageLimitProvider } from "../ports/usage-limit-provider";

const OPENKODO_USAGE_URL = "https://api.openkodo.ai/api/plugin/usage";
const OPENKODO_USAGE_TIMEOUT_MS = 10_000;

const OpenKodoUsageResponseSchema = Type.Object({
  plan_used_pct: Type.Number({ minimum: 0 }),
  period_end: Type.String(),
  window_5h_used_pct: Type.Optional(Type.Number({ minimum: 0 })),
  window_7d_used_pct: Type.Optional(Type.Number({ minimum: 0 })),
});

function formatValidationErrors(value: unknown): string {
  return [...Errors(OpenKodoUsageResponseSchema, value)]
    .slice(0, 3)
    .map((error) => `${error.instancePath || "$"}: ${error.message}`)
    .join("; ");
}

export class OpenKodoUsageProvider implements UsageLimitProvider {
  constructor(private readonly apiKey: string) {}

  async getMonthlyUsageLimit(): Promise<MonthlyUsageLimit> {
    const response = await ky
      .get(OPENKODO_USAGE_URL, {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${this.apiKey}`,
          "User-Agent": "klein/0.1.0",
        },
        retry: {
          limit: 1,
          methods: ["get"],
        },
        timeout: OPENKODO_USAGE_TIMEOUT_MS,
      })
      .json<unknown>();

    if (!Check(OpenKodoUsageResponseSchema, response)) {
      throw new Error(`OpenKodo usage response is invalid: ${formatValidationErrors(response)}`);
    }

    const resetsAt = new Date(response.period_end);
    if (Number.isNaN(resetsAt.getTime())) {
      throw new TypeError("OpenKodo usage response contains an invalid reset timestamp");
    }

    const percentages = [
      response.plan_used_pct,
      response.window_5h_used_pct,
      response.window_7d_used_pct,
    ];
    const status = percentages.some((percentage) => percentage !== undefined && percentage >= 100)
      ? "rate-limited"
      : "ok";

    return {
      resetsAt,
      status,
      usedPercentage: response.plan_used_pct,
    };
  }
}
