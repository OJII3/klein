import type {
  UserMemory as ContractUserMemory,
  UserMemoryEditor,
  UserMemoryReader,
  UserMemorySummary as ContractUserMemorySummary,
} from "@klein/webui-api";

import type {
  UserMemoryEditor as SourceUserMemoryEditor,
  UserMemoryReader as SourceUserMemoryReader,
} from "@modules/user-memory/ports/user-memory-store";

export type UserMemoryWebSource = SourceUserMemoryReader & SourceUserMemoryEditor;

export function createUserMemoryWebAdapter(
  source: UserMemoryWebSource | undefined,
): (UserMemoryReader & UserMemoryEditor) | undefined {
  if (!source) return undefined;
  return {
    list: async () =>
      (await source.list()).map((summary): ContractUserMemorySummary => ({
        userId: summary.userId,
        discordId: summary.discordId,
        displayName: summary.displayName,
        summary: summary.summary,
        impression: summary.impression,
        updatedAt: summary.updatedAt,
      })),
    read: async (userId) => {
      const memory = await source.read(userId);
      return memory ? toContractUserMemory(memory) : undefined;
    },
    delete: (userId) => source.delete(userId),
  };
}

function toContractUserMemory(memory: {
  readonly discordId: string;
  readonly displayName: string;
  readonly nickname?: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly summary: string;
  readonly impression: number;
  readonly updatedAt: string;
  readonly facts: string;
  readonly history: string;
  readonly inCommon: string;
  readonly strengthening: string;
  readonly recent: string;
}): ContractUserMemory {
  return {
    discordId: memory.discordId,
    displayName: memory.displayName,
    ...(memory.nickname !== undefined ? { nickname: memory.nickname } : {}),
    ...(memory.firstName !== undefined ? { firstName: memory.firstName } : {}),
    ...(memory.lastName !== undefined ? { lastName: memory.lastName } : {}),
    summary: memory.summary,
    impression: memory.impression,
    updatedAt: memory.updatedAt,
    facts: memory.facts,
    history: memory.history,
    inCommon: memory.inCommon,
    strengthening: memory.strengthening,
    recent: memory.recent,
  };
}
