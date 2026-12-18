import type { DiscordMessage } from "@modules/discord/domain/discord-message";

import type { SharedMemoryLocation } from "../domain/shared-memory";
import type { MemoryRelevanceImage, MemoryRelevanceMessage } from "./memory-relevance-filter";

export interface SharedMemoryConversation {
  getContext(
    location: SharedMemoryLocation,
    request?: {
      readonly query?: string;
      readonly recentConversation?: readonly MemoryRelevanceMessage[];
      readonly images?: readonly MemoryRelevanceImage[];
    },
  ): Promise<string | undefined>;
  enqueue(message: DiscordMessage): void;
}
