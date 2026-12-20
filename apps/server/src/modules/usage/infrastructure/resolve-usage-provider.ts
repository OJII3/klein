import type { AppConfig } from "@shared/contracts/config-schema";
import { EstimatedUsageProvider } from "./estimated-usage-provider";
import { OpenCodeGoUsageProvider } from "./opencode-go-usage-provider";
import { OpenKodoUsageProvider } from "./openkodo-usage-provider";
import type { UsageLimitProvider } from "../ports/usage-limit-provider";

const GOOGLE_MONTHLY_BUDGET_USD = 10;

export interface ResolveUsageProviderInput {
  readonly agentDirectory: string;
  readonly provider: AppConfig["llm"]["provider"];
  readonly openCodeGoApiKey?: string;
  readonly openKodoApiKey?: string;
}

export function resolveUsageProvider(
  input: ResolveUsageProviderInput,
): UsageLimitProvider | undefined {
  switch (input.provider) {
    case "google":
      return new EstimatedUsageProvider(input.agentDirectory, "google", GOOGLE_MONTHLY_BUDGET_USD);
    case "opencode-go":
      return input.openCodeGoApiKey
        ? new OpenCodeGoUsageProvider(input.openCodeGoApiKey)
        : undefined;
    case "openkodo":
      return input.openKodoApiKey ? new OpenKodoUsageProvider(input.openKodoApiKey) : undefined;
    default:
      // Why: local and third-party OpenAI-compatible providers expose no usage limit.
      return undefined;
  }
}
