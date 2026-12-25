import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Logger } from "pino";

import type { AgentImageAnalyzer } from "@agents/core/agent-factory";
import type { WorkerControl } from "@shared/contracts/worker-control";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { DiscordUserResolver } from "@modules/discord/ports/discord-user-resolver";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import type { WatchCheckRunner } from "@modules/scheduling/ports/watch-check-runner";
import type { TextToSpeech } from "@modules/tts/ports/text-to-speech";
import type { UserMemoryStore } from "@modules/user-memory/ports/user-memory-store";
import type { LocationReader } from "@modules/location/ports/location-store";
import type { RouteMapService } from "@modules/map/ports/map-sources";
import {
  ownerAccessScope,
  PUBLIC_ACCESS_SCOPE,
  resolveConversationPrincipal,
  type AccessScope,
} from "@shared/kernel/access";
import { createReminderTools } from "../tools/reminder";
import type { ProactiveToolOperations } from "@modules/proactivity/ports/proactive-operations";
import { createProactiveTools } from "../tools/proactive";
import type { InitiativeGoalTools } from "@modules/initiative/ports/initiative-operations";
import { createInitiativeTools } from "../tools/initiative";
import { createPromiseGuard, type PromiseGuardMode } from "../tools/promise-guard";
import { createUserMemoryTools } from "../tools/user-memory";
import { createWatchTools } from "../tools/watch";
import { createLocationTools } from "../tools/location";
import { createRouteMapTools } from "../tools/route-map";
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
  readonly discordUserDirectory?: DiscordUserResolver;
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

/**
 * Why: this gate checks `=== undefined`, so it is meant for object/function dependencies only;
 * a future falsy dependency (`""`, `0`, `false`, `null`) would be gated differently from the
 * previous truthiness checks.
 */
function whenAvailable<TDependency>(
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
  const { ownerFeaturesAllowed, ownerUserId, ownerScopeWithoutFeatures } = principal;
  /**
   * Why: ownerScopeWithoutFeatures is derived from the input accessScope before the fallback
   * below, so a future change to the fallback condition must not silently diverge from it.
   */
  const accessScope =
    principal.accessScope ??
    (ownerUserId !== undefined ? ownerAccessScope(ownerUserId) : PUBLIC_ACCESS_SCOPE);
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
  /**
   * Why: tool declaration order shapes the LLM-facing prompt prefix cache, so availability and
   * position of every group live in this single ordered list.
   */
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
      ),
      createDiscordChannelHistoryTool(
        options.channelApi,
        options.channelId,
        channelHistoryStore,
        ownerUserId !== undefined ? { userId: ownerUserId } : undefined,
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
