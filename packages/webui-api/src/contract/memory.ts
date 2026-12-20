import type { SharedMemoryFile, SharedMemoryScope } from "../http/schemas";

export type {
  DeletedResponse,
  MemoryScope,
  MemoryScopeSummary,
  MemoryScopesResponse,
  SavedResponse,
  SharedMemoryFile,
  SharedMemoryGuild,
  SharedMemoryScope,
  UserMemory,
  UserMemoryResponse,
  UserMemorySummary,
} from "../http/schemas";

export type SharedMemory = Pick<SharedMemoryFile, "facts" | "preferences">;

export const USER_MEMORY_SECTION_KEYS = [
  "facts",
  "history",
  "inCommon",
  "strengthening",
  "recent",
] as const;

export type UserMemorySectionKey = (typeof USER_MEMORY_SECTION_KEYS)[number];

export function sharedMemoryScopeKey(scope: SharedMemoryScope): string {
  switch (scope.type) {
    case "guild":
      return "guild";
    case "channel":
      return `channel:${scope.channelId}`;
    case "thread":
      return `thread:${scope.channelId}:${scope.threadId}`;
    default: {
      const exhaustive: never = scope;
      throw new Error(`Unsupported shared memory scope: ${String(exhaustive)}`);
    }
  }
}
