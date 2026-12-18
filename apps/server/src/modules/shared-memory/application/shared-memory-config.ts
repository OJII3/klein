import type { ModelConfiguration } from "@shared/contracts/model-configuration";

const DEFAULT_SHARED_MEMORY_DIRECTORY = ".runtime/memory";
const DEFAULT_SHARED_MEMORY_IDLE_SECONDS = 180;
const DEFAULT_SHARED_MEMORY_MAX_BATCH_AGE_SECONDS = 1800;
const DEFAULT_SHARED_MEMORY_MAX_BATCH_MESSAGES = 32;

export interface SharedMemoryFeatureConfig {
  readonly enabled: boolean;
  readonly directory?: string;
  readonly llm?: ModelConfiguration;
  readonly idleSeconds?: number;
  readonly maxBatchAgeSeconds?: number;
  readonly maxBatchMessages?: number;
  readonly relevance?: {
    readonly mode: "off" | "shadow" | "on";
    readonly provider: string;
    readonly model: string;
    readonly image?: SharedMemoryRelevanceImageConfig;
    readonly threshold?: number;
    readonly maxCandidates?: number;
    readonly timeoutMs?: number;
  };
}

export interface SharedMemoryConfigInput {
  readonly sharedMemory: SharedMemoryFeatureConfig;
  readonly llm: ModelConfiguration;
}

export interface SharedMemoryRelevanceImageConfig {
  readonly provider: string;
  readonly model: string;
}

export interface SharedMemoryRelevanceConfig {
  readonly mode: "shadow" | "on";
  readonly provider: string;
  readonly model: string;
  readonly image?: SharedMemoryRelevanceImageConfig;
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
  readonly llm: ModelConfiguration;
  readonly relevance?: SharedMemoryRelevanceConfig;
}

export function resolveSharedMemoryConfig(input: SharedMemoryConfigInput): SharedMemoryConfig {
  const { sharedMemory, llm } = input;
  const relevance = sharedMemory.relevance;

  return {
    enabled: sharedMemory.enabled,
    directory: sharedMemory.directory ?? DEFAULT_SHARED_MEMORY_DIRECTORY,
    idleSeconds: sharedMemory.idleSeconds ?? DEFAULT_SHARED_MEMORY_IDLE_SECONDS,
    maxBatchAgeSeconds:
      sharedMemory.maxBatchAgeSeconds ?? DEFAULT_SHARED_MEMORY_MAX_BATCH_AGE_SECONDS,
    maxBatchMessages: sharedMemory.maxBatchMessages ?? DEFAULT_SHARED_MEMORY_MAX_BATCH_MESSAGES,
    llm: sharedMemory.llm ?? llm,
    ...(relevance && relevance.mode !== "off"
      ? {
          relevance: {
            maxCandidates: relevance.maxCandidates ?? 8,
            mode: relevance.mode,
            model: relevance.model,
            provider: relevance.provider,
            ...(relevance.image
              ? {
                  image: {
                    model: relevance.image.model,
                    provider: relevance.image.provider,
                  },
                }
              : {}),
            threshold: relevance.threshold ?? 0.4,
            timeoutMs: relevance.timeoutMs ?? 1200,
          },
        }
      : {}),
  };
}
