import type { ModelConfiguration } from "@shared/model/llm/model-configuration";
import { getModelProviderDescriptor } from "@shared/model/llm/model-provider-registry";
import { EstimatedUsageProvider } from "./estimated-usage-provider";
import { FireworksNexusUsageProvider } from "./fireworks-nexus-usage-provider";
import { OpenCodeGoUsageProvider } from "./opencode-go-usage-provider";
import type { UsageLimitProvider } from "../ports/usage-limit-provider";

export interface ResolveUsageProviderInput {
  readonly agentDirectory: string;
  readonly provider: ModelConfiguration["provider"];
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
    case "fireworks-nexus": {
      const apiKey = input.providerApiKeys.get(descriptor.id);
      return apiKey
        ? new FireworksNexusUsageProvider(apiKey, descriptor.usage.monthlyBudgetUsd)
        : undefined;
    }
    default:
      return undefined;
  }
}
