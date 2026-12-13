import type { DiscordMessage } from "@modules/discord/domain/discord-message";

import type { SharedMemoryLocation } from "../domain/shared-memory";

export interface SharedMemoryConversation {
  getContext(
    location: SharedMemoryLocation,
    request?: { readonly query?: string },
  ): Promise<string | undefined>;
  enqueue(message: DiscordMessage): void;
}
