export {
  resolveSharedMemoryConfig,
  type SharedMemoryConfig,
} from "./application/shared-memory-config";
export { SharedMemoryCoordinator } from "./application/shared-memory-coordinator";
export type { SharedMemoryScope } from "./domain/shared-memory";
export type { SharedMemoryConversation } from "./ports/shared-memory-conversation";
export type { SharedMemoryEditor, SharedMemoryReader } from "./ports/shared-memory-store";
