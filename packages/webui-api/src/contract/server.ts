import type { MemoryScopeSummary, UserMemorySummary } from "./memory";

export interface HealthResponse {
  readonly ok: boolean;
}

export interface MetaResponse {
  readonly displayName: string;
}

export interface ChannelSummary {
  readonly channelId: string;
  readonly name: string;
}

export interface ChannelsResponse {
  readonly items: ChannelSummary[];
}

export interface GuildSummary {
  readonly guildId: string;
  readonly name: string;
}

export interface GuildsResponse {
  readonly items: GuildSummary[];
}

export interface MemoryScopesResponse {
  readonly enabled: boolean;
  readonly items: MemoryScopeSummary[];
  readonly userMemoryEnabled: boolean;
  readonly users: UserMemorySummary[];
}
