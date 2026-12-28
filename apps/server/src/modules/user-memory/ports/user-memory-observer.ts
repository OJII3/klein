import type { DiscordMessage } from "@shared/model/discord/message";

export interface UserMemoryObserver {
  observe(message: DiscordMessage): Promise<void>;
}
