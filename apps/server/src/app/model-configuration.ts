import type { AppConfig } from "./config/config-schema";
import { resolveVoiceChatConfig } from "@modules/discord/application/voice-chat-config";
import { resolveSharedMemoryConfig } from "@modules/shared-memory/application/shared-memory-config";
import { resolveUserMemoryConfig } from "@modules/user-memory/application/user-memory-config";
import { whenEnabled } from "./feature-wiring";

export interface ConfiguredModel {
  readonly provider: string;
  readonly model: string;
  readonly thinkingLevel?: AppConfig["llm"]["thinkingLevel"];
}

export function collectModelsInUse(config: AppConfig): ConfiguredModel[] {
  const memory = resolveSharedMemoryConfig({
    sharedMemory: config.features.sharedMemory,
    llm: config.llm,
  });
  const userMemory = resolveUserMemoryConfig({
    userMemory: config.features.userMemory,
    llm: config.llm,
  });
  const voiceChat = resolveVoiceChatConfig(config.features.voiceChat);
  const proactivity = config.features.proactivity;
  const initiative = whenEnabled(proactivity, (proactivityConfig) =>
    whenEnabled(
      proactivityConfig.initiative,
      (initiativeConfig) => initiativeConfig.llm ?? config.llm,
    ),
  );
  const models: (ConfiguredModel | undefined)[] = [
    config.llm,
    config.llm.image,
    config.llm.surfaceRewrite,
    config.llm.worker,
    config.llm.workerResultTranslate,
    voiceChat?.llm,
    whenEnabled(memory, (memoryConfig) => memoryConfig.llm),
    whenEnabled(userMemory, (userMemoryConfig) => userMemoryConfig.llm),
    initiative,
  ];

  return models.filter((model): model is ConfiguredModel => model !== undefined);
}
