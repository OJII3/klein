import type { AppConfig } from "./config-schema";
import { resolveVoiceChatConfig } from "@modules/discord/application/voice-chat-config";
import { resolveSharedMemoryConfig } from "@modules/shared-memory/application/shared-memory-config";
import { resolveUserMemoryConfig } from "@modules/user-memory/application/user-memory-config";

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
  const initiative =
    proactivity?.enabled && proactivity.initiative?.enabled
      ? (proactivity.initiative.llm ?? config.llm)
      : undefined;
  const models: (ConfiguredModel | undefined)[] = [
    config.llm,
    config.llm.image,
    config.llm.surfaceRewrite,
    config.llm.worker,
    config.llm.workerResultTranslate,
    voiceChat?.llm,
    memory.enabled ? memory.llm : undefined,
    userMemory?.enabled ? userMemory.llm : undefined,
    initiative,
  ];

  return models.filter((model): model is ConfiguredModel => model !== undefined);
}
