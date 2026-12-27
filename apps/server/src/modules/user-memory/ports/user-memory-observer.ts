import type { DiscordMessage } from "@shared/kernel/discord-message";

export interface UserMemoryObserver {
  observe(message: DiscordMessage): Promise<void>;
}
