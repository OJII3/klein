import type { ConfiguredModel } from "./model-configuration";

export interface EnvironmentCredentials {
  readonly discordBotToken: string;
  readonly openCodeGoApiKey?: string;
  readonly openKodoApiKey?: string;
  readonly tunnelToken?: string;
  readonly slackUserToken?: string;
  readonly slackAppToken?: string;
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

export function resolveCredentials({
  modelsInUse,
  environment,
}: ResolveCredentialsInput): EnvironmentCredentials {
  const discordBotToken = optionalValue(environment, "DISCORD_BOT_TOKEN");
  if (!discordBotToken) {
    throw new Error("DISCORD_BOT_TOKEN is required");
  }

  const openCodeGoApiKey = optionalValue(environment, "OPENCODE_API_KEY");
  if (!openCodeGoApiKey && modelsInUse.some((model) => model.provider === "opencode-go")) {
    throw new Error("OPENCODE_API_KEY is required");
  }

  const openKodoApiKey =
    optionalValue(environment, "OPENKODO_API_KEY") ?? optionalValue(environment, "OPENKODO_KEY");
  if (!openKodoApiKey && modelsInUse.some((model) => model.provider === "openkodo")) {
    throw new Error("OPENKODO_API_KEY is required");
  }

  const tunnelToken = optionalValue(environment, "TUNNEL_TOKEN");
  const slackUserToken = optionalValue(environment, "SLACK_USER_TOKEN");
  const slackAppToken = optionalValue(environment, "SLACK_APP_TOKEN");

  return {
    discordBotToken,
    ...(openCodeGoApiKey ? { openCodeGoApiKey } : {}),
    ...(openKodoApiKey ? { openKodoApiKey } : {}),
    ...(tunnelToken ? { tunnelToken } : {}),
    ...(slackUserToken ? { slackUserToken } : {}),
    ...(slackAppToken ? { slackAppToken } : {}),
  };
}
