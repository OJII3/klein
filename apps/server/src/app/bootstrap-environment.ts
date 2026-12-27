import { resolve } from "node:path";

import { parseCliOptions } from "./cli-options";
import { loadConfig } from "./config";
import { resolveCredentials } from "./credentials";
import { createLogFilePath, createLogger } from "./logger";
import { collectModelsInUse } from "./model-configuration";
import {
  loadConversationPromptSources,
  loadPromptFile,
  NO_PROMPT_CAPABILITIES,
  PROACTIVITY_PROMPT_PATH,
  renderConditionalPrompt,
} from "@application/conversation/prompt";
import { loadProfile } from "./profile";
import { resolveStateDir } from "./runtime-paths";
import { migrateStateDirectories } from "./state-migration";
import { resolveVoiceChatConfig } from "@modules/discord/application/voice-chat-config";
import { resolveSharedMemoryConfig } from "@modules/shared-memory/application/shared-memory-config";
import { resolveProactivityConfig } from "@modules/proactivity/infrastructure/proactive-config";
import { resolveInitiativeConfig } from "@modules/initiative/infrastructure/initiative-config";
import { resolveUserMemoryConfig } from "@modules/user-memory/application/user-memory-config";
import { resolveLogDirectory } from "@webui/infrastructure/webui-config";
import { pickDefined, whenEnabled } from "./feature-wiring";

export interface BootstrapProcessInput {
  readonly args: readonly string[];
  readonly environment: Readonly<Record<string, string | undefined>>;
}

export async function loadBootstrapEnvironment(input: BootstrapProcessInput) {
  const { sessionMode } = parseCliOptions(input.args);
  const config = await loadConfig(undefined, input.environment);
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
  const extraDirectories = whenEnabled(userMemoryConfig, (userMemory) =>
    userMemory.directory === undefined ? ["user-memory"] : [],
  );
  await migrateStateDirectories({
    agentDir,
    stateDir,
    logger,
    ...pickDefined({ extraDirectories }),
  });
  const proactivityConfig = resolveProactivityConfig(config.features.proactivity, stateDir);
  const initiativeConfig = resolveInitiativeConfig(
    { initiative: config.features.proactivity?.initiative, llm: config.llm },
    stateDir,
    proactivityConfig.enabled,
  );
  const proactivityPromptFile = whenEnabled(proactivityConfig, () => PROACTIVITY_PROMPT_PATH);
  const conversationPrompt = await loadConversationPromptSources({
    systemPromptFile: profile.systemPromptFile,
    ...pickDefined({ proactivityPromptFile }),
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
    ? renderConditionalPrompt(
        await loadPromptFile(profile.voiceSystemPromptFile),
        NO_PROMPT_CAPABILITIES,
      )
    : undefined;

  return {
    sessionMode,
    config,
    profile,
    logDirectory,
    logger,
    agentDir,
    stateDir,
    userMemoryConfig,
    proactivityConfig,
    initiativeConfig,
    conversationPrompt,
    voiceChatConfig,
    sharedMemoryConfig,
    modelsInUse,
    credentials,
    ownerUserId,
    voiceSystemPrompt,
    environment: input.environment,
  };
}
