import { listModelProviderDescriptors } from "@shared/contracts/model-provider-registry";
import type { ConfiguredModel } from "./model-configuration";

export interface EnvironmentCredentials {
  readonly discordBotToken: string;
  readonly providerApiKeys: ReadonlyMap<string, string>;
  readonly tunnelToken?: string;
}

export interface ResolveCredentialsInput {
  readonly modelsInUse: readonly ConfiguredModel[];
  readonly environment: Readonly<Record<string, string | undefined>>;
}

function optionalValue(
  environment: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  return environment[name] || undefined;
}

function readEnvironmentCredential(
  environment: Readonly<Record<string, string | undefined>>,
  names: readonly string[],
): string | undefined {
  for (const name of names) {
    const value = optionalValue(environment, name);
    if (value !== undefined) return value;
  }
  return undefined;
}

function resolveProviderApiKeys(
  modelsInUse: readonly ConfiguredModel[],
  environment: Readonly<Record<string, string | undefined>>,
): ReadonlyMap<string, string> {
  const providersInUse = new Set(modelsInUse.map((model) => model.provider));
  const providerApiKeys = new Map<string, string>();
  for (const descriptor of listModelProviderDescriptors()) {
    if (descriptor.auth.kind !== "environment") continue;
    const apiKey = readEnvironmentCredential(environment, descriptor.auth.environmentVariables);
    if (apiKey !== undefined) {
      providerApiKeys.set(descriptor.id, apiKey);
      continue;
    }
    if (providersInUse.has(descriptor.id)) {
      throw new Error(descriptor.auth.missingMessage);
    }
  }
  return providerApiKeys;
}

export function resolveCredentials({
  modelsInUse,
  environment,
}: ResolveCredentialsInput): EnvironmentCredentials {
  const discordBotToken = optionalValue(environment, "DISCORD_BOT_TOKEN");
  if (!discordBotToken) {
    throw new Error("DISCORD_BOT_TOKEN is required");
  }

  const providerApiKeys = resolveProviderApiKeys(modelsInUse, environment);
  const tunnelToken = optionalValue(environment, "TUNNEL_TOKEN");

  return {
    discordBotToken,
    providerApiKeys,
    ...(tunnelToken ? { tunnelToken } : {}),
  };
}
