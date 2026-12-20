import { resolve } from "node:path";

import { parseCliOptions } from "./cli-options";
import { loadConfig } from "./config";
import { resolveSlackDigestConfig } from "@modules/slack-digest/application/slack-digest-config";
import { resolveCredentials } from "./credentials";
import { createLogFilePath, createLogger } from "./logger";
import { collectModelsInUse } from "./model-configuration";
import { loadConversationSystemPrompt, loadPromptFile, PROACTIVITY_PROMPT_PATH } from "./prompt";
import { loadProfile } from "./profile";
import { resolveStateDir } from "./runtime-paths";
import { migrateStateDirectories } from "./state-migration";
import { resolveVoiceChatConfig } from "@modules/discord/application/voice-chat-config";
import { resolveSharedMemoryConfig } from "@modules/shared-memory/application/shared-memory-config";
import { resolveProactivityConfig } from "@modules/proactivity/infrastructure/proactive-config";
import { resolveInitiativeConfig } from "@modules/initiative/infrastructure/initiative-config";
import { resolveUserMemoryConfig } from "@modules/user-memory/application/user-memory-config";
import { resolveLogDirectory } from "@modules/webui/infrastructure/webui-config";

export interface BootstrapProcessInput {
  readonly args: readonly string[];
  readonly environment: Readonly<Record<string, string | undefined>>;
}

export async function loadBootstrapEnvironment(input: BootstrapProcessInput) {
  const { sessionMode } = parseCliOptions(input.args);
  const config = await loadConfig(undefined, input.environment);
  const slackDigestConfig = resolveSlackDigestConfig(config.features.slackDigest);
  const profile = await loadProfile(config.profile);
  const logDirectory = resolveLogDirectory(config);
  const logger = createLogger({
    filePath: createLogFilePath(logDirectory),
    level: input.environment.KLEIN_LOG_LEVEL || "info",
    environment: input.environment,
  });
  logger.info({ event: "application_starting" }, "Starting Klein");

  const agentDir = resolve(config.runtime.agentDir);
  const stateDir = resolveStateDir(config);
  const userMemoryConfig = resolveUserMemoryConfig({
    userMemory: config.features.userMemory,
    llm: config.llm,
  });
  await migrateStateDirectories({
    agentDir,
    stateDir,
    logger,
    extraDirectories:
      userMemoryConfig?.enabled === true && userMemoryConfig.directory === undefined
        ? ["user-memory"]
        : [],
  });
  const proactivityConfig = resolveProactivityConfig(config.features.proactivity, stateDir);
  const initiativeConfig = resolveInitiativeConfig(
    { initiative: config.features.proactivity?.initiative, llm: config.llm },
    stateDir,
    proactivityConfig.enabled,
  );
  const systemPrompt = await loadConversationSystemPrompt({
    systemPromptFile: profile.systemPromptFile,
    ...(proactivityConfig.enabled ? { proactivityPromptFile: PROACTIVITY_PROMPT_PATH } : {}),
  });
  const voiceChatConfig = resolveVoiceChatConfig(config.features.voiceChat);
  const sharedMemoryConfig = resolveSharedMemoryConfig({
    sharedMemory: config.features.sharedMemory,
    llm: config.llm,
  });
  const modelsInUse = collectModelsInUse(config);
  const credentials = resolveCredentials({ modelsInUse, environment: input.environment });
  const ownerUserId = config.owner?.discord.userId;
  const voiceSystemPrompt = voiceChatConfig
    ? await loadPromptFile(profile.voiceSystemPromptFile)
    : undefined;

  return {
    sessionMode,
    config,
    slackDigestConfig,
    profile,
    logDirectory,
    logger,
    agentDir,
    stateDir,
    userMemoryConfig,
    proactivityConfig,
    initiativeConfig,
    systemPrompt,
    voiceChatConfig,
    sharedMemoryConfig,
    modelsInUse,
    credentials,
    ownerUserId,
    voiceSystemPrompt,
    environment: input.environment,
  };
}
