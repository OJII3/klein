import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

import type { AgentImageAnalyzer } from "@agents/core/agent-factory";
import type { DiscordChannelApi, DiscordUserDirectory } from "@modules/discord";
import type { ScheduledTaskStore, WatchCheckRunner } from "@modules/scheduling";
import type { AccessScope } from "@shared/model/access";
import type { CodingBackendLookup } from "@modules/coding";
import { createCodingSessionTools } from "@agents/tools/coding-session";
import { createWatchTools } from "@agents/tools/watch";
import { createDiscordImageAnalysis, createDiscordReadTool } from "./discord-read";
import {
  createDiscordUserProfileTool,
  type DiscordUserProfileToolDependencies,
} from "./discord-user-profile";

export function createWorkerTools(
  channelApi: Pick<DiscordChannelApi, "readMessage" | "getChannelLocation">,
  channelId: string,
  accessScope: AccessScope,
  ownerWorkerId: string,
  scheduledTaskStore: ScheduledTaskStore,
  watchCheckRunner: WatchCheckRunner,
  requester?: Parameters<DiscordChannelApi["readMessage"]>[1],
  analyzeImage?: AgentImageAnalyzer,
  codingBackends?: CodingBackendLookup,
  userProfiles?: DiscordUserProfileToolDependencies,
  ownerFeaturesAllowed = false,
  discordUserDirectory?: Pick<DiscordUserDirectory, "remember">,
): readonly ToolDefinition[] {
  return [
    createDiscordReadTool(
      channelApi,
      channelId,
      createDiscordImageAnalysis(analyzeImage),
      requester,
      discordUserDirectory,
    ),
    ...(userProfiles ? [createDiscordUserProfileTool(channelApi, channelId, userProfiles)] : []),
    ...createWatchTools(
      scheduledTaskStore,
      channelId,
      accessScope,
      watchCheckRunner,
      ownerWorkerId,
      ownerFeaturesAllowed,
    ),
    ...(codingBackends ? createCodingSessionTools(codingBackends) : []),
  ];
}
