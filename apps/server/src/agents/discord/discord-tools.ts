import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Logger } from "pino";

import type { AgentImageAnalyzer } from "@agents/core/agent-factory";
import type { WorkerControl } from "@modules/worker";
import type { DiscordChannelApi, DiscordUserDirectory } from "@modules/discord";
import type { ScheduledTaskStore, WatchCheckRunner } from "@modules/scheduling";
import type { TextToSpeech } from "@modules/voice";
import type { UserMemoryStore } from "@modules/user-memory";
import type { LocationReader } from "@modules/location";
import type { RouteMapService } from "@modules/map";
import {
  isOwnerScopeWithoutFeatures,
  ownerAccessScope,
  PUBLIC_ACCESS_SCOPE,
  resolveConversationPrincipal,
  type AccessScope,
} from "@shared/model/access";
import { createReminderTools } from "@agents/tools/reminder";
import type { ProactiveToolOperations } from "@modules/proactivity";
import { createProactiveTools } from "@agents/tools/proactive";
import type { InitiativeGoalTools } from "@modules/initiative";
import { createInitiativeTools } from "@agents/tools/initiative";
import { createPromiseGuard, type PromiseGuardMode } from "@agents/tools/promise-guard";
import { createUserMemoryTools } from "@agents/tools/user-memory";
import { createWatchTools } from "@agents/tools/watch";
import { createLocationTools } from "@agents/tools/location";
import { createRouteMapTools } from "@agents/tools/route-map";
import { createDiscordAskTool } from "./tools/discord-ask";
import {
  createDiscordChannelHistoryContentTool,
  createDiscordChannelHistoryTool,
  DiscordChannelHistoryStore,
} from "./tools/discord-channel-history";
import { createDiscordImageAnalysis, createDiscordReadTool } from "./tools/discord-read";
import { createDiscordSendImageTool } from "./tools/discord-send-image";
import { createDiscordSendTool } from "./tools/discord-send";
import { createDiscordSilentTool } from "./tools/discord-silent";
import { createDiscordSpeakTool } from "./tools/discord-speak";
import { createDiscordVoiceTool } from "./tools/discord-voice";
import { createWorkerControlTools } from "./tools/worker-control";

export interface DiscordAgentToolsOptions {
  readonly analyzeImage?: AgentImageAnalyzer;
  readonly channelApi: Pick<
    DiscordChannelApi,
    | "readMessage"
    | "readMessages"
    | "sendMessage"
    | "sendChoices"
    | "sendTyping"
    | "sendAudio"
    | "sendImage"
  >;
  readonly channelId: string;
  readonly requesterUserId?: () => string | undefined;
  readonly ownerFeaturesAllowed: boolean;
  readonly ownerUserId?: string;
  readonly accessScope?: AccessScope;
  readonly speak?: (text: string, toolCallId?: string) => Promise<void>;
  readonly tts?: TextToSpeech;
  readonly scheduledTaskStore?: ScheduledTaskStore;
  readonly watchCheckRunner: WatchCheckRunner;
  readonly userMemoryStore?: UserMemoryStore;
  readonly discordUserDirectory?: Pick<DiscordUserDirectory, "resolve" | "remember">;
  readonly workers?: WorkerControl;
  readonly sessionFilePath?: () => string | undefined;
  readonly proactive?: ProactiveToolOperations;
  readonly initiative?: InitiativeGoalTools;
  readonly location?: LocationReader;
  readonly map?: RouteMapService;
  readonly promiseGuard?: { readonly mode: PromiseGuardMode; readonly logger: Logger };
  readonly onMessageSent?: () => void;
}

type DiscordToolProvider = () => readonly ToolDefinition[];

function whenAvailable<TDependency extends object>(
  dependency: TDependency | undefined,
  create: (dependency: TDependency) => readonly ToolDefinition[],
): DiscordToolProvider {
  return () => (dependency === undefined ? [] : create(dependency));
}

/** Why: call from the composition root, not from the agent itself. */
export function createDiscordAgentTools(
  options: DiscordAgentToolsOptions,
): readonly ToolDefinition[] {
  const principal = resolveConversationPrincipal({
    accessScope: options.accessScope,
    ownerUserId: options.ownerUserId,
    ownerFeaturesAllowed: options.ownerFeaturesAllowed,
  });
  const { ownerFeaturesAllowed, ownerUserId } = principal;
  const accessScope =
    principal.accessScope ??
    (ownerUserId !== undefined ? ownerAccessScope(ownerUserId) : PUBLIC_ACCESS_SCOPE);
  const ownerScopeWithoutFeatures = isOwnerScopeWithoutFeatures(accessScope, ownerFeaturesAllowed);
  const proactive = options.proactive;
  const promiseGuard =
    proactive && options.promiseGuard && !ownerScopeWithoutFeatures
      ? createPromiseGuard({
          mode: options.promiseGuard.mode,
          channelId: options.channelId,
          listActiveFollowUps: async () =>
            (await proactive.listFollowUps(options.channelId, accessScope)).filter(
              (followUp) => followUp.status === "active" || followUp.status === "notified",
            ),
          logger: options.promiseGuard.logger,
        })
      : undefined;
  const channelHistoryStore = new DiscordChannelHistoryStore();
  const userMemoryAccess =
    options.userMemoryStore && options.discordUserDirectory
      ? ownerFeaturesAllowed
        ? ({ kind: "owner" } as const)
        : accessScope !== PUBLIC_ACCESS_SCOPE && options.requesterUserId
          ? ({ kind: "self", requesterUserId: options.requesterUserId } as const)
          : undefined
      : undefined;
  /** Why: tool declaration order is part of the LLM-facing prompt prefix, so changing the order invalidates the prompt cache. */
  const toolProviders: readonly DiscordToolProvider[] = [
    whenAvailable(options.workers, (workers) =>
      createWorkerControlTools(
        workers,
        options.channelId,
        accessScope,
        ownerFeaturesAllowed,
        options.sessionFilePath,
      ),
    ),
    () => [
      createDiscordReadTool(
        options.channelApi,
        options.channelId,
        createDiscordImageAnalysis(options.analyzeImage),
        ownerUserId !== undefined ? { userId: ownerUserId } : undefined,
        options.discordUserDirectory,
      ),
      createDiscordChannelHistoryTool(
        options.channelApi,
        options.channelId,
        channelHistoryStore,
        ownerUserId !== undefined ? { userId: ownerUserId } : undefined,
        options.discordUserDirectory,
      ),
      createDiscordChannelHistoryContentTool(channelHistoryStore),
    ],
    whenAvailable(options.requesterUserId, (requesterUserId) => [
      createDiscordAskTool(
        options.channelApi,
        options.channelId,
        requesterUserId,
        options.onMessageSent,
      ),
    ]),
    () =>
      options.speak
        ? [createDiscordSpeakTool(options.speak, options.onMessageSent)]
        : [
            createDiscordSendTool(
              options.channelApi,
              options.channelId,
              promiseGuard,
              options.onMessageSent,
              options.discordUserDirectory,
            ),
          ],
    () => [createDiscordSilentTool()],
    whenAvailable(!options.speak ? options.tts : undefined, (tts) => [
      createDiscordVoiceTool(options.channelApi, options.channelId, tts, options.onMessageSent),
    ]),
    () => [
      createDiscordSendImageTool(
        options.channelApi,
        options.channelId,
        promiseGuard,
        options.onMessageSent,
        options.discordUserDirectory,
      ),
    ],
    whenAvailable(
      !ownerScopeWithoutFeatures ? options.scheduledTaskStore : undefined,
      (scheduledTaskStore) => [
        ...createReminderTools(
          scheduledTaskStore,
          options.channelId,
          accessScope,
          ownerFeaturesAllowed,
        ),
        ...createWatchTools(
          scheduledTaskStore,
          options.channelId,
          accessScope,
          options.watchCheckRunner,
          undefined,
          ownerFeaturesAllowed,
        ),
      ],
    ),
    whenAvailable(
      options.userMemoryStore && options.discordUserDirectory && userMemoryAccess
        ? {
            store: options.userMemoryStore,
            directory: options.discordUserDirectory,
            access: userMemoryAccess,
          }
        : undefined,
      ({ store, directory, access }) => createUserMemoryTools(store, directory, access),
    ),
    whenAvailable(
      !ownerScopeWithoutFeatures ? options.proactive : undefined,
      (proactiveOperations) =>
        createProactiveTools(
          proactiveOperations,
          options.channelId,
          accessScope,
          ownerFeaturesAllowed,
        ),
    ),
    whenAvailable(
      options.initiative && accessScope !== PUBLIC_ACCESS_SCOPE && !ownerScopeWithoutFeatures
        ? options.initiative
        : undefined,
      (initiative) =>
        createInitiativeTools(initiative, options.channelId, accessScope, ownerFeaturesAllowed),
    ),
    whenAvailable(options.location && ownerUserId ? options.location : undefined, (location) =>
      createLocationTools(location),
    ),
    whenAvailable(
      options.location && options.map && ownerUserId
        ? { location: options.location, map: options.map }
        : undefined,
      ({ location, map }) => createRouteMapTools(location, map),
    ),
  ];
  return toolProviders.flatMap((createTools) => createTools());
}
