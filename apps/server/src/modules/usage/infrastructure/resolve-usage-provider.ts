import type { AppConfig } from "@shared/contracts/config-schema";
import { getModelProviderDescriptor } from "@shared/contracts/model-provider-registry";
import { EstimatedUsageProvider } from "./estimated-usage-provider";
import { OpenCodeGoUsageProvider } from "./opencode-go-usage-provider";
import { OpenKodoUsageProvider } from "./openkodo-usage-provider";
import type { UsageLimitProvider } from "../ports/usage-limit-provider";

export interface ResolveUsageProviderInput {
  readonly agentDirectory: string;
  readonly provider: AppConfig["llm"]["provider"];
  readonly providerApiKeys: ReadonlyMap<string, string>;
}

export function resolveUsageProvider(
  input: ResolveUsageProviderInput,
): UsageLimitProvider | undefined {
  const descriptor = getModelProviderDescriptor(input.provider);
  switch (descriptor.usage.kind) {
    case "none":
      return undefined;
    case "estimated":
      return new EstimatedUsageProvider(
        input.agentDirectory,
        descriptor.id,
        descriptor.usage.monthlyBudgetUsd,
      );
    case "opencode-go": {
      const apiKey = input.providerApiKeys.get(descriptor.id);
      return apiKey ? new OpenCodeGoUsageProvider(apiKey) : undefined;
    }
    case "openkodo": {
      const apiKey = input.providerApiKeys.get(descriptor.id);
      return apiKey ? new OpenKodoUsageProvider(apiKey) : undefined;
    }
    default:
      return undefined;
  }
}
