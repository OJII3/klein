import type { DiscordDmAccessDecision } from "../domain/discord-access-policy";

export type { DiscordDmAccessDecision } from "../domain/discord-access-policy";

export interface DiscordDmAccessStore {
  load(): Promise<void>;
  get(userId: string): DiscordDmAccessDecision | undefined;
  set(userId: string, decision: DiscordDmAccessDecision, at: string | number | Date): Promise<void>;
}
