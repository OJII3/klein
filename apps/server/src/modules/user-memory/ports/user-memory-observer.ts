import type { DiscordMessage } from "@shared/contracts/discord-message";

export interface UserMemoryObserver {
  observe(message: DiscordMessage): Promise<void>;
}
