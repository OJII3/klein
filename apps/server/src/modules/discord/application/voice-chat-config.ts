import type { ModelConfiguration } from "@shared/contracts/model-configuration";

const DEFAULT_VOICE_CHAT_LANGUAGE = "ja";

export interface VoiceChatFeatureConfig {
  readonly enabled: boolean;
  readonly asrServerUrl: string;
  readonly language?: string;
  readonly llm?: ModelConfiguration;
  readonly classifier?: {
    readonly provider: string;
    readonly model: string;
  };
}

export interface VoiceChatConfig {
  readonly asrServerUrl: string;
  readonly language: string;
  readonly llm?: ModelConfiguration;
  readonly classifier?: {
    readonly provider: string;
    readonly model: string;
  };
}

export function resolveVoiceChatConfig(
  config: VoiceChatFeatureConfig | undefined,
): VoiceChatConfig | undefined {
  if (!config?.enabled) {
    return undefined;
  }

  return {
    asrServerUrl: config.asrServerUrl,
    language: config.language ?? DEFAULT_VOICE_CHAT_LANGUAGE,
    ...(config.llm ? { llm: config.llm } : {}),
    ...(config.classifier ? { classifier: config.classifier } : {}),
  };
}
