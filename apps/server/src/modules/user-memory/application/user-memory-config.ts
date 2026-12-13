import type { ModelConfiguration } from "@shared/contracts/model-configuration";

export interface UserMemoryFeatureConfig {
  readonly enabled: boolean;
  readonly directory?: string;
  readonly llm?: ModelConfiguration;
}

export interface UserMemoryConfigInput {
  readonly userMemory: UserMemoryFeatureConfig | undefined;
  readonly llm: ModelConfiguration;
}

export interface UserMemoryConfig {
  readonly enabled: boolean;
  readonly directory?: string;
  readonly llm: ModelConfiguration;
}

export function resolveUserMemoryConfig(
  input: UserMemoryConfigInput,
): UserMemoryConfig | undefined {
  const { userMemory, llm } = input;
  if (!userMemory) return undefined;

  return {
    enabled: userMemory.enabled,
    ...(userMemory.directory ? { directory: userMemory.directory } : {}),
    llm: userMemory.llm ?? llm,
  };
}
