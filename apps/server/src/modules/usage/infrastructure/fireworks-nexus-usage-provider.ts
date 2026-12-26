import ky from "ky";
import { Check, Errors } from "typebox/value";
import { Type } from "typebox";

import type { MonthlyUsageLimit } from "../domain/monthly-usage-limit";
import type { UsageLimitProvider } from "../ports/usage-limit-provider";

const FIREWORKS_API_BASE_URL = "https://api.fireworks.ai";
const FIREWORKS_VERIFY_API_KEY_URL = `${FIREWORKS_API_BASE_URL}/verifyApiKey`;
const FIREWORKS_USAGE_TIMEOUT_MS = 10_000;
const FIREWORKS_USAGE_GROUP_BY = ["MODEL"] as const;

const MoneySchema = Type.Object({
  currencyCode: Type.Literal("USD"),
  units: Type.String({ pattern: "^-?\\d+$" }),
  nanos: Type.Integer(),
});

const UsageSavingsResponseSchema = Type.Object({
  total: Type.Object({
    actualTotalCost: MoneySchema,
  }),
});

interface UsageDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

interface UsageQueryBody {
  readonly startDate: UsageDate;
  readonly endDate: UsageDate;
  readonly groupBy: readonly string[];
  readonly scope?: "SELF";
}

function formatValidationErrors(value: unknown): string {
  return [...Errors(UsageSavingsResponseSchema, value)]
    .slice(0, 3)
    .map((error) => `${error.instancePath || "$"}: ${error.message}`)
    .join("; ");
}

function utcMonthStart(date: Date, monthOffset: number): UsageDate {
  const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + monthOffset));
  return {
    year: month.getUTCFullYear(),
    month: month.getUTCMonth() + 1,
    day: 1,
  };
}

function parseMoney(money: { readonly units: string; readonly nanos: number }): number {
  return Number(money.units) + money.nanos / 1e9;
}

export class FireworksNexusUsageProvider implements UsageLimitProvider {
  private accountId: string | undefined;

  constructor(
    private readonly apiKey: string,
    private readonly monthlyBudgetUsd: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getMonthlyUsageLimit(): Promise<MonthlyUsageLimit> {
    const now = this.now();
    const startDate = utcMonthStart(now, 0);
    const endDate = utcMonthStart(now, 1);
    const accountId = await this.resolveAccountId();
    const totalCost = await this.queryActualTotalCost(accountId, startDate, endDate);

    return {
      status: "ok",
      usedPercentage: (parseMoney(totalCost) / this.monthlyBudgetUsd) * 100,
      resetsAt: new Date(Date.UTC(endDate.year, endDate.month - 1, endDate.day)),
    };
  }

  private async resolveAccountId(): Promise<string> {
    if (this.accountId !== undefined) return this.accountId;

    const response = await ky.get(FIREWORKS_VERIFY_API_KEY_URL, {
      headers: this.headers(),
      retry: {
        limit: 1,
        methods: ["get"],
      },
      signal: AbortSignal.timeout(FIREWORKS_USAGE_TIMEOUT_MS),
      timeout: FIREWORKS_USAGE_TIMEOUT_MS,
    });
    // External: verifyApiKey reports the account owning the API key in the x-fireworks-account-id header, prefixed with "accounts/".
    const accountId = response.headers
      .get("x-fireworks-account-id")
      ?.trim()
      .replace(/^accounts\//, "");
    if (!accountId) {
      throw new Error("Fireworks API key verification did not return an account id");
    }

    this.accountId = accountId;
    return accountId;
  }

  private async queryActualTotalCost(
    accountId: string,
    startDate: UsageDate,
    endDate: UsageDate,
  ): Promise<{ readonly units: string; readonly nanos: number }> {
    const url = `${FIREWORKS_API_BASE_URL}/v1/accounts/${encodeURIComponent(accountId)}/usageSavings:query`;
    let response = await this.postUsageQuery(url, {
      startDate,
      endDate,
      groupBy: FIREWORKS_USAGE_GROUP_BY,
    });
    // Protocol: usageSavings:query defaults to ACCOUNT scope, which requires an admin key; a member key can query SELF scope instead.
    if (response.status === 403) {
      response = await this.postUsageQuery(url, {
        startDate,
        endDate,
        groupBy: FIREWORKS_USAGE_GROUP_BY,
        scope: "SELF",
      });
    }
    if (!response.ok) {
      throw new Error(`Fireworks usage request failed with HTTP ${response.status}`);
    }

    const body: unknown = await response.json();
    if (!Check(UsageSavingsResponseSchema, body)) {
      throw new Error(`Fireworks usage response is invalid: ${formatValidationErrors(body)}`);
    }

    return body.total.actualTotalCost;
  }

  private postUsageQuery(url: string, body: UsageQueryBody): Promise<Response> {
    return ky.post(url, {
      json: body,
      headers: this.headers(),
      retry: 0,
      signal: AbortSignal.timeout(FIREWORKS_USAGE_TIMEOUT_MS),
      throwHttpErrors: false,
      timeout: FIREWORKS_USAGE_TIMEOUT_MS,
    });
  }

  private headers(): Record<string, string> {
    return {
      Accept: "application/json",
      Authorization: `Bearer ${this.apiKey}`,
      "User-Agent": "klein/0.1.0",
    };
  }
}
