import type { DiscordMessage } from "@modules/discord/domain/discord-message";

export interface UserMemoryObserver {
  observe(message: DiscordMessage): Promise<void>;
}
