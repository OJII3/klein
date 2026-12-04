import type { AppConfig } from "@app/config-schema";

const DEFAULT_SHARED_MEMORY_DIRECTORY = ".runtime/memory";
const DEFAULT_SHARED_MEMORY_IDLE_SECONDS = 180;
const DEFAULT_SHARED_MEMORY_MAX_BATCH_AGE_SECONDS = 1800;
const DEFAULT_SHARED_MEMORY_MAX_BATCH_MESSAGES = 32;

export interface SharedMemoryRelevanceConfig {
  readonly mode: "shadow" | "on";
  readonly provider: string;
  readonly model: string;
  readonly threshold: number;
  readonly maxCandidates: number;
  readonly timeoutMs: number;
}

export interface SharedMemoryConfig {
  readonly enabled: boolean;
  readonly directory: string;
  readonly idleSeconds: number;
  readonly maxBatchAgeSeconds: number;
  readonly maxBatchMessages: number;
  readonly llm: Pick<AppConfig["llm"], "provider" | "model" | "thinkingLevel">;
  readonly relevance?: SharedMemoryRelevanceConfig;
}

export function resolveSharedMemoryConfig(config: AppConfig): SharedMemoryConfig {
  const sharedMemory = config.features.sharedMemory;
  const relevance = sharedMemory.relevance;

  return {
    enabled: sharedMemory.enabled,
    directory: sharedMemory.directory ?? DEFAULT_SHARED_MEMORY_DIRECTORY,
    idleSeconds: sharedMemory.idleSeconds ?? DEFAULT_SHARED_MEMORY_IDLE_SECONDS,
    maxBatchAgeSeconds:
      sharedMemory.maxBatchAgeSeconds ?? DEFAULT_SHARED_MEMORY_MAX_BATCH_AGE_SECONDS,
    maxBatchMessages: sharedMemory.maxBatchMessages ?? DEFAULT_SHARED_MEMORY_MAX_BATCH_MESSAGES,
    llm: sharedMemory.llm ?? config.llm,
    ...(relevance && relevance.mode !== "off"
      ? {
          relevance: {
            maxCandidates: relevance.maxCandidates ?? 8,
            mode: relevance.mode,
            model: relevance.model,
            provider: relevance.provider,
            threshold: relevance.threshold ?? 0.4,
            timeoutMs: relevance.timeoutMs ?? 1200,
          },
        }
      : {}),
  };
}
