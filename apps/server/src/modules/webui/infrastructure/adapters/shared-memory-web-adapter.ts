import type {
  MemoryScopeReader,
  SharedMemoryEditor,
  SharedMemoryScope as ContractSharedMemoryScope,
} from "@klein/webui-api";

import type { SharedMemoryScope as SourceSharedMemoryScope } from "@modules/shared-memory/domain/shared-memory";
import type {
  SharedMemoryEditor as SourceSharedMemoryEditor,
  SharedMemoryReader as SourceSharedMemoryReader,
} from "@modules/shared-memory/ports/shared-memory-store";

export type SharedMemoryWebSource = SourceSharedMemoryReader & SourceSharedMemoryEditor;

export function createSharedMemoryWebAdapter(
  source: SharedMemoryWebSource | undefined,
): (MemoryScopeReader & SharedMemoryEditor) | undefined {
  if (!source) return undefined;
  return {
    async listScopes() {
      return (await source.listGuilds()).map((summary) => ({
        entryCount: summary.itemCount,
        scope: { guildId: summary.guildId, type: "guild" as const },
        updatedAt: summary.updatedAt,
      }));
    },
    async readGuild(guildId: string) {
      const guild = await source.readGuild(guildId);
      return {
        guildId: guild.guildId,
        files: guild.files.map((file) => ({
          scope: toContractScope(file.scope),
          content: file.content,
          facts: [...file.facts],
          preferences: [...file.preferences],
          updatedAt: file.updatedAt,
        })),
      };
    },
    writeFile: (guildId, scope, content) =>
      source.writeFile(guildId, toSourceScope(scope), content),
    deleteFile: (guildId, scope) => source.deleteFile(guildId, toSourceScope(scope)),
  };
}

function toContractScope(scope: SourceSharedMemoryScope): ContractSharedMemoryScope {
  switch (scope.type) {
    case "guild":
      return { type: "guild" };
    case "channel":
      return { type: "channel", channelId: scope.channelId };
    case "thread":
      return { type: "thread", channelId: scope.channelId, threadId: scope.threadId };
    default: {
      const exhaustive: never = scope;
      throw new Error(`Unsupported shared memory scope: ${String(exhaustive)}`);
    }
  }
}

function toSourceScope(scope: ContractSharedMemoryScope): SourceSharedMemoryScope {
  switch (scope.type) {
    case "guild":
      return { type: "guild" };
    case "channel":
      return { type: "channel", channelId: scope.channelId };
    case "thread":
      return { type: "thread", channelId: scope.channelId, threadId: scope.threadId };
    default: {
      const exhaustive: never = scope;
      throw new Error(`Unsupported shared memory scope: ${String(exhaustive)}`);
    }
  }
}
