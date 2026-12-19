import { resolve } from "node:path";

import { AgentCoordinator } from "./agent-coordinator";
import { FileChannelSessionStateStore } from "./channel-session-state-store";
import { parseCliOptions } from "./cli-options";
import { loadConfig } from "./config";
import { ConversationInbox } from "./conversation-inbox";
import { resolveCredentials } from "./credentials";
import { createLogFilePath, createLogger, flushLogger } from "./logger";
import { collectModelsInUse } from "./model-configuration";
import { loadConversationSystemPrompt, loadPromptFile, PROACTIVITY_PROMPT_PATH } from "./prompt";
import { loadProfile } from "./profile";
import { resolveStateDir } from "./runtime-paths";
import { createShutdownRunner } from "./shutdown";
import { migrateStateDirectories } from "./state-migration";
import { TaskCoordinator } from "@shared/contracts/task-coordinator";
import { sharedBrowserDisplayManager } from "@runtime/browser/display";
import { createWatchFetchTool } from "@runtime/pi/watch-fetch-tool";
import { createWatchGitHubApiTool } from "@runtime/pi/watch-github-tool";
import { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import { createBotChannelLister } from "@modules/discord/application/bot-channel-list";
import { resolveVoiceChatConfig } from "@modules/discord/application/voice-chat-config";
import { createDiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";
import { FileDiscordUserStore } from "@modules/discord/infrastructure/file-discord-user-store";
import { resolveSharedMemoryConfig } from "@modules/shared-memory/application/shared-memory-config";
import { resolveProactivityConfig } from "@modules/proactivity/infrastructure/proactive-config";
import { resolveInitiativeConfig } from "@modules/initiative/infrastructure/initiative-config";
import { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import { resolveUserMemoryConfig } from "@modules/user-memory/application/user-memory-config";
import { createGetMonthlyUsageLimit } from "@modules/usage/application/get-monthly-usage-limit";
import { createDiscordUsageStatusUpdater } from "@modules/usage/application/discord-usage-status";
import { resolveUsageProvider } from "@modules/usage/infrastructure/resolve-usage-provider";
import { resolveLogDirectory } from "@modules/webui/infrastructure/webui-config";
import { Sbv2Tts } from "@modules/tts/infrastructure/sbv2-tts";
import { SlackDigestDelivery } from "@modules/slack-digest/application/slack-digest-delivery";
import { resolveSlackDigestConfig } from "@modules/slack-digest/application/slack-digest-config";
import { FileSlackDigestSpool } from "@modules/slack-digest/infrastructure/file-slack-digest-spool";
import { FileScheduledTaskStore } from "@modules/scheduling/infrastructure/file-scheduled-task-store";
import { QuickJsWatchCheckRunner } from "@modules/scheduling/infrastructure/quickjs-watch-check-runner";
import { LocationCoordinator } from "@modules/location/application/location-coordinator";
import { FileLocationStore } from "@modules/location/infrastructure/file-location-store";
import { MapService } from "@modules/map/application/map-service";
import {
  NominatimGeocoder,
  NOMINATIM_SEARCH_ENDPOINT,
} from "@modules/map/infrastructure/nominatim-geocoder";
import { OSM_TILE_ENDPOINT, OsmTileSource } from "@modules/map/infrastructure/osm-tile-source";
import { SvgMapRenderer } from "@modules/map/infrastructure/svg-map-renderer";
import {
  VALHALLA_ROUTE_ENDPOINT,
  ValhallaRoutePlanner,
} from "@modules/map/infrastructure/valhalla-route-planner";
import type { DiscordReactionEvent } from "@modules/discord/domain/discord-reaction";
import { createLateRef } from "./bootstrap-late-ref";
import { createModelRuntime } from "./bootstrap-model-runtime";
import { createSlackRuntime } from "./bootstrap-slack";
import { createWorkerRuntime } from "./bootstrap-worker";
import { createMemoryRuntime } from "./bootstrap-memory";
import {
  createProactivityRuntime,
  createProactiveCheckInCoordinator,
} from "./bootstrap-proactivity";
import { createDiscordRuntime, createDiscordStores } from "./bootstrap-discord";
import { createWebUiRuntime } from "./bootstrap-webui";

const DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS = 60 * 60 * 1_000;
const CHANNEL_CONTEXT_ROTATION_CHECK_INTERVAL_MS = 60 * 1_000;
const WORKER_IDLE_CHECK_INTERVAL_MS = 60 * 1_000;
const SCHEDULED_TASK_CHECK_INTERVAL_MS = 10 * 1_000;
const INITIATIVE_PLAN_CHECK_INTERVAL_MS = 60 * 1_000;
const PROACTIVE_CHECK_IN_INTERVAL_MS = 60 * 1_000;
const SHUTDOWN_TIMEOUT_MS = 20 * 1_000;

export async function bootstrapApplication(): Promise<void> {
  const { sessionMode } = parseCliOptions(process.argv.slice(2));
  const config = await loadConfig();
  const slackDigestConfig = resolveSlackDigestConfig(config.features.slackDigest);
  const profile = await loadProfile(config.profile);
  const logDirectory = resolveLogDirectory(config);
  const logger = createLogger({ filePath: createLogFilePath(logDirectory) });
  logger.info({ event: "application_starting" }, "Starting Klein");

  const agentDir = resolve(config.runtime.agentDir);
  const stateDir = resolveStateDir(config);
  const userMemoryConfig = resolveUserMemoryConfig({
    userMemory: config.features.userMemory,
    llm: config.llm,
  });
  await migrateStateDirectories({
    agentDir,
    stateDir,
    logger,
    extraDirectories:
      userMemoryConfig?.enabled === true && userMemoryConfig.directory === undefined
        ? ["user-memory"]
        : [],
  });
  const proactivityConfig = resolveProactivityConfig(config.features.proactivity, stateDir);
  const initiativeConfig = resolveInitiativeConfig(
    { initiative: config.features.proactivity?.initiative, llm: config.llm },
    stateDir,
    proactivityConfig.enabled,
  );
  const systemPrompt = await loadConversationSystemPrompt({
    systemPromptFile: profile.systemPromptFile,
    ...(proactivityConfig.enabled ? { proactivityPromptFile: PROACTIVITY_PROMPT_PATH } : {}),
  });
  const voiceChatConfig = resolveVoiceChatConfig(config.features.voiceChat);
  const sharedMemoryConfig = resolveSharedMemoryConfig({
    sharedMemory: config.features.sharedMemory,
    llm: config.llm,
  });
  const modelsInUse = collectModelsInUse(config);
  const credentials = resolveCredentials({ modelsInUse, environment: process.env });
  const discordOperatingState = new DiscordOperatingState();
  const ownerUserId = config.owner?.discord.userId;
  const voiceSystemPrompt = voiceChatConfig
    ? await loadPromptFile(profile.voiceSystemPromptFile)
    : undefined;
  const taskCoordinator = new TaskCoordinator();
  const conversationInbox = new ConversationInbox(stateDir);
  const tts = config.features.tts?.enabled ? new Sbv2Tts(config.features.tts.serverUrl) : undefined;
  const discordUserDirectory = new DiscordUserDirectory(
    new FileDiscordUserStore(resolve(stateDir, "discord-users.json")),
    logger,
  );
  await discordUserDirectory.load();
  const channelSessionStateStore = new FileChannelSessionStateStore(
    resolve(stateDir, "channel-sessions"),
  );
  const scheduledTaskStore = new FileScheduledTaskStore(resolve(stateDir, "schedules"));
  const location = new LocationCoordinator(
    new FileLocationStore(resolve(stateDir, "location", "fixes.json")),
  );
  await location.load();
  const map = new MapService({
    geocoder: new NominatimGeocoder({ endpoint: NOMINATIM_SEARCH_ENDPOINT }),
    routePlanner: new ValhallaRoutePlanner({ endpoint: VALHALLA_ROUTE_ENDPOINT }),
    renderer: new SvgMapRenderer({
      tileSource: new OsmTileSource({
        cacheDirectory: resolve(stateDir, "map-cache", "tiles"),
        endpoint: OSM_TILE_ENDPOINT,
      }),
    }),
    imageDirectory: resolve(stateDir, "maps", "routes"),
  });
  const watchToolCatalog = {
    tools: [
      createWatchFetchTool({ agentDir }),
      ...(ownerUserId ? [createWatchGitHubApiTool()] : []),
    ],
  };
  const watchCheckRunner = new QuickJsWatchCheckRunner({
    tools: watchToolCatalog.tools,
    ...(ownerUserId ? { ownerUserId } : {}),
  });
  const {
    channelRuleStore,
    discordAccessRuleStore,
    discordAccessRequestStore,
    discordDmAccessStore,
    discordDmAccessRequestStore,
    discordChannelLinkStore,
    discordChannelLinkRequestStore,
  } = await createDiscordStores(stateDir);
  const discordRef = createLateRef<DiscordJsService>("discordService");
  const discordAccessPolicy = createDiscordAccessPolicy(
    config.discord.access,
    ownerUserId,
    discordAccessRuleStore,
    (target) => discordChannelLinkStore.getLink(target)?.userId,
    () => discordRef.peek()?.selfUserId,
    (userId) => discordDmAccessStore.get(userId),
  );
  const userMemoryDirectory =
    userMemoryConfig?.enabled === true
      ? userMemoryConfig.directory
        ? resolve(userMemoryConfig.directory)
        : resolve(stateDir, "user-memory")
      : undefined;
  const userMemoryStore = userMemoryDirectory
    ? new MarkdownUserMemoryStore(userMemoryDirectory)
    : undefined;

  const {
    modelRuntime,
    workerResultTranslator,
    workerResultTranslateConfig,
    initiativePlanner,
    sessionRunner,
    transcriptQueueSelector,
    relevanceFilter,
    relevanceConfiguration,
    evalFeedbackObserver,
    piAgentFactory,
    voiceChatAgentFactory,
  } = await createModelRuntime({
    agentDir,
    characterName: profile.characterName,
    llm: config.llm,
    skillsDirectories: profile.skillsDirectories,
    logger,
    sessionMode,
    permissions: config.permissions,
    modelsInUse,
    voiceChatConfig,
    sharedMemoryConfig,
    initiativeConfig,
    discordAccessPolicy,
    ownerUserId,
    taskCoordinator,
    watchToolCatalog,
  });

  const slack = createSlackRuntime({
    slackUserToken: credentials.slackUserToken,
    slackAppToken: credentials.slackAppToken,
    logger,
    piAgentFactory,
    systemPrompt,
  });
  const slackConversationRunner = slack.slackConversationRunner;
  let slackGateway = slack.slackGateway;

  const agentRef = createLateRef<AgentCoordinator>("agentCoordinator");
  const browserDisplay = await sharedBrowserDisplayManager.ensure().catch((error: unknown) => {
    logger.warn(
      { err: error, event: "browser_display_unavailable" },
      "The headful browser display is unavailable; browser sessions will run headless. Install Xvfb and restart Klein to enable headful browsing.",
    );
    return undefined;
  });
  const { secretService, authRequestService, workerAgentCoordinator } = await createWorkerRuntime({
    agentDir,
    stateDir,
    skillsDirectories: profile.skillsDirectories,
    llm: config.llm,
    logger,
    piAgentFactory,
    modelRuntime,
    sessionRunner,
    taskCoordinator,
    scheduledTaskStore,
    watchCheckRunner,
    discordUserDirectory,
    ownerUserId,
    browserDisplay,
    workerResultTranslateConfig,
    getDiscordService: () => discordRef.get(),
    onWorkerResult: (delivery) =>
      agentRef
        .get()
        .deliverWorkerResult(delivery.conversationKey, delivery.accessScope, delivery.result),
    releaseWorkerSchedules: (worker) => agentRef.get().releaseWorkerSchedules(worker),
  });

  const { sharedMemoryCoordinator, userMemoryCoordinator } = createMemoryRuntime({
    sharedMemoryConfig,
    userMemoryConfig,
    userMemoryStore,
    userMemoryDirectory,
    sessionRunner,
    modelRuntime,
    taskCoordinator,
    logger,
    relevanceConfiguration,
    relevanceFilter,
  });

  const {
    proactiveCoordinator,
    initiativeCoordinator,
    proactivePreferenceStore,
    proactiveFollowUpStore,
    proactiveSignalStore,
    initiativeGoalStore,
  } = createProactivityRuntime({
    proactivityConfig,
    initiativeConfig,
    initiativePlanner,
    modelRuntime,
    signalTitleLlm: initiativeConfig.enabled ? initiativeConfig.llm : config.llm,
    scheduledTaskStore,
    workerAgentCoordinator,
    discordOperatingState,
    channelSessionStateStore,
    userMemoryStore,
    sharedMemoryCoordinator,
    ownerUserId,
    agentDir,
    logger,
    getChannelLocation: (channelId) => discordRef.get().getChannelLocation(channelId),
  });

  const { discordService, createDiscordAgent } = createDiscordRuntime({
    token: credentials.discordBotToken,
    accessPolicy: discordAccessPolicy,
    logger,
    operatingState: discordOperatingState,
    voiceChatConfig,
    voiceSystemPrompt,
    voiceChatAgentFactory,
    transcriptQueueSelector,
    userMemoryCoordinator,
    discordUserDirectory,
    userMemoryStore,
    watchCheckRunner,
    scheduledTaskStore,
    tts,
    piAgentFactory,
    systemPrompt,
    ownerUserId,
    characterName: profile.characterName,
    proactivityConfig,
    proactiveCoordinator,
    initiativeCoordinator,
    workerAgentCoordinator,
    channelRuleStore,
    discordAccessRuleStore,
    discordAccessRequestStore,
    discordChannelLinkStore,
    discordChannelLinkRequestStore,
    discordDmAccessStore,
    discordDmAccessRequestStore,
    secretService,
    authRequestService,
    location,
    map,
    getDiscordService: () => discordRef.get(),
  });
  discordRef.set(discordService);

  const agentCoordinator = new AgentCoordinator({
    accessPolicy: discordAccessPolicy,
    dmAccessMode: config.discord.access.directMessages,
    requestDmAccess: (request) => discordService.requestDmAccess(request),
    characterName: profile.characterName,
    workers: workerAgentCoordinator,
    ownerUserId,
    createDiscordAgent,
    channelSessionStateStore,
    channelRuleStore,
    channelApi: discordService,
    logger,
    discordUserDirectory,
    sharedMemoryCoordinator,
    operatingState: discordOperatingState,
    ...(proactiveCoordinator ? { proactive: proactiveCoordinator } : {}),
    ...(initiativeCoordinator ? { initiative: initiativeCoordinator } : {}),
    scheduledTaskStore,
    userMemoryCoordinator,
    userMemoryStore,
    inbox: conversationInbox,
    watchCheckRunner,
    taskCoordinator,
    ...(workerResultTranslator ? { workerResultTranslator } : {}),
    ...(workerResultTranslateConfig?.targetLanguage
      ? { workerResultTranslateTargetLanguage: workerResultTranslateConfig.targetLanguage }
      : {}),
  });
  agentRef.set(agentCoordinator);

  const slackDigestDelivery =
    slackDigestConfig && ownerUserId
      ? new SlackDigestDelivery({
          spool: new FileSlackDigestSpool(slackDigestConfig.inboxDir),
          operatingState: discordOperatingState,
          ownerUserId,
          promptEvent: (input) => agentCoordinator.promptEvent(input),
          logger,
        })
      : undefined;
  if (slackDigestConfig && !ownerUserId) {
    logger.warn(
      { event: "slack_digest_owner_missing" },
      "Slack digest delivery is disabled because no owner Discord user is configured",
    );
  }

  const proactiveCheckInCoordinator =
    proactivityConfig.checkIns.enabled && ownerUserId
      ? createProactiveCheckInCoordinator({
          proactivityConfig,
          stateDir,
          discordOperatingState,
          discordService,
          ownerUserId,
          listBotChannels: createBotChannelLister({
            linkStore: discordChannelLinkStore,
            getSelfUserId: () => discordService.selfUserId,
            getChannelLocation: (channelId) => discordService.getChannelLocation(channelId),
          }),
          agentCoordinator,
          logger,
        })
      : undefined;

  const usageProvider = resolveUsageProvider({
    agentDirectory: agentDir,
    provider: config.llm.provider,
    openCodeGoApiKey: credentials.openCodeGoApiKey,
    openKodoApiKey: credentials.openKodoApiKey,
  });
  const getMonthlyUsageLimit = usageProvider
    ? createGetMonthlyUsageLimit(usageProvider)
    : undefined;
  const updateDiscordUsageStatus = createDiscordUsageStatusUpdater({
    ...(getMonthlyUsageLimit ? { getMonthlyUsageLimit } : {}),
    activity: discordService,
    logger,
  });

  const webUi = await createWebUiRuntime({
    config,
    profile,
    logger,
    sharedMemoryCoordinator,
    userMemoryStore,
    channelSessionStateStore,
    discordService,
    agentDir,
    logDirectory,
    ownerUserId,
    tunnelToken: credentials.tunnelToken,
    proactivityEnabled: proactivityConfig.enabled,
    proactivePreferenceStore,
    proactiveFollowUpStore,
    proactiveSignalStore,
    initiativeGoalStore,
    location,
  });

  let usageStatusInterval: ReturnType<typeof setInterval> | undefined;
  let contextRotationInterval: ReturnType<typeof setInterval> | undefined;
  let workerCleanupInterval: ReturnType<typeof setInterval> | undefined;
  let scheduledTaskCheckInterval: ReturnType<typeof setInterval> | undefined;
  let initiativePlanInterval: ReturnType<typeof setInterval> | undefined;
  let proactiveCheckInInterval: ReturnType<typeof setInterval> | undefined;
  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ event: "shutdown_started", signal }, "Shutting down");

    if (usageStatusInterval) {
      clearInterval(usageStatusInterval);
      usageStatusInterval = undefined;
    }
    if (contextRotationInterval) {
      clearInterval(contextRotationInterval);
      contextRotationInterval = undefined;
    }
    if (workerCleanupInterval) {
      clearInterval(workerCleanupInterval);
      workerCleanupInterval = undefined;
    }
    if (scheduledTaskCheckInterval) {
      clearInterval(scheduledTaskCheckInterval);
      scheduledTaskCheckInterval = undefined;
    }
    if (initiativePlanInterval) {
      clearInterval(initiativePlanInterval);
      initiativePlanInterval = undefined;
    }
    if (proactiveCheckInInterval) {
      clearInterval(proactiveCheckInInterval);
      proactiveCheckInInterval = undefined;
    }
    await webUi?.stop();
    await slackGateway?.stop();
    await slackConversationRunner?.dispose();
    discordService.stopAccepting();
    await workerAgentCoordinator.dispose();
    await Promise.all([sharedMemoryCoordinator?.flush(), userMemoryCoordinator?.flush()]);
    sharedMemoryCoordinator?.dispose();
    userMemoryCoordinator?.dispose();
    await taskCoordinator.waitForCompletion();
    await discordService.stop();
    await agentCoordinator.dispose();
    await evalFeedbackObserver.flush();
    await discordUserDirectory.flush();
    logger.info({ event: "shutdown_completed" }, "Shutdown complete");
    flushLogger(logger);
  };

  const runShutdown = createShutdownRunner({
    timeoutMs: SHUTDOWN_TIMEOUT_MS,
    shutdown,
    onTimeout: (signal) => {
      logger.error(
        { event: "shutdown_timeout", signal },
        "Shutdown did not finish in time; forcing exit",
      );
    },
    onError: (error, signal) => {
      logger.error({ err: error, event: "shutdown_failed", signal }, "Shutdown failed");
    },
    exit: (code) => process.exit(code),
  });

  process.once("SIGINT", () => {
    void runShutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void runShutdown("SIGTERM");
  });

  try {
    const pendingReactions: DiscordReactionEvent[] = [];
    let restoringReactions = true;
    await workerAgentCoordinator.load();
    await discordService.start(
      (message) => agentCoordinator.acceptDiscordMessage(message),
      (reaction) => {
        if (restoringReactions) {
          pendingReactions.push(reaction);
          return Promise.resolve();
        }
        return discordOperatingState.isActive()
          ? evalFeedbackObserver.handleReaction(reaction)
          : Promise.resolve();
      },
    );
    await discordService.reconcileApprovals();
    await agentCoordinator.initialize();
    await workerAgentCoordinator.resumePendingWork();
    restoringReactions = false;
    await Promise.all(
      pendingReactions.map((reaction) =>
        discordOperatingState.isActive()
          ? evalFeedbackObserver.handleReaction(reaction)
          : Promise.resolve(),
      ),
    );
    if (slackGateway && slackConversationRunner) {
      const gateway = slackGateway;
      const runner = slackConversationRunner;
      try {
        await gateway.start((message) => runner.handle(message));
      } catch (error) {
        logger.warn(
          { err: error, event: "slack_startup_failed" },
          "Slack integration is disabled because startup failed",
        );
        await gateway.stop();
        slackGateway = undefined;
      }
    }
  } catch (error) {
    logger.fatal({ err: error, event: "startup_failed" }, "Klein failed to start");
    await runShutdown("startup_failed", 1);
    throw error;
  }
  const runChannelContextRotationCheck = (): void => {
    void taskCoordinator
      .run(() => agentCoordinator.rotateIdleChannels())
      .catch((error: unknown) => {
        logger.error(
          { err: error, event: "channel_context_rotation_check_failed" },
          "Failed to check Discord channel context rotation",
        );
      });
  };
  runChannelContextRotationCheck();
  contextRotationInterval = setInterval(
    runChannelContextRotationCheck,
    CHANNEL_CONTEXT_ROTATION_CHECK_INTERVAL_MS,
  );
  const runWorkerIdleCleanup = (): void => {
    void taskCoordinator
      .run(async () => {
        await workerAgentCoordinator.closeIdleWorkers();
      })
      .catch((error: unknown) => {
        logger.error(
          { err: error, event: "worker_idle_cleanup_failed" },
          "Failed to close idle workers",
        );
      });
  };
  runWorkerIdleCleanup();
  workerCleanupInterval = setInterval(runWorkerIdleCleanup, WORKER_IDLE_CHECK_INTERVAL_MS);
  const runInitiativePlan = (): void => {
    if (!initiativeCoordinator) return;
    void taskCoordinator
      .run(() => initiativeCoordinator.planDueChannels())
      .catch((error: unknown) => {
        logger.warn(
          { err: error, event: "initiative_plan_check_failed" },
          "Failed to check initiative planning",
        );
      });
  };
  const runInitiativeGoalDelivery = (): void => {
    if (!initiativeCoordinator) return;
    void taskCoordinator
      .run(() => initiativeCoordinator.deliverDueGoals())
      .catch((error: unknown) => {
        logger.warn(
          { err: error, event: "initiative_goal_check_failed" },
          "Failed to check due initiative goals",
        );
      });
  };
  const runProactiveCheckIns = (): void => {
    if (!proactiveCheckInCoordinator) return;
    void taskCoordinator
      .run(() => proactiveCheckInCoordinator.tick())
      .catch((error: unknown) => {
        logger.warn(
          { err: error, event: "proactive_check_in_check_failed" },
          "Failed to check proactive check-ins",
        );
      });
  };
  const runSlackDigestDelivery = (): void => {
    if (!slackDigestDelivery) return;
    void slackDigestDelivery.deliver().catch((error: unknown) => {
      logger.warn(
        { err: error, event: "slack_digest_check_failed" },
        "Failed to check slack-watch digests",
      );
    });
  };
  void agentCoordinator.deliverDueTasks();
  void agentCoordinator.deliverDueDigests();
  runInitiativeGoalDelivery();
  runInitiativePlan();
  runProactiveCheckIns();
  runSlackDigestDelivery();
  scheduledTaskCheckInterval = setInterval(() => {
    void agentCoordinator.deliverDueTasks();
    void agentCoordinator.deliverDueDigests();
    runInitiativeGoalDelivery();
    runInitiativePlan();
    runProactiveCheckIns();
    runSlackDigestDelivery();
  }, SCHEDULED_TASK_CHECK_INTERVAL_MS);
  initiativePlanInterval = setInterval(runInitiativePlan, INITIATIVE_PLAN_CHECK_INTERVAL_MS);
  proactiveCheckInInterval = setInterval(runProactiveCheckIns, PROACTIVE_CHECK_IN_INTERVAL_MS);
  await updateDiscordUsageStatus();
  usageStatusInterval = setInterval(() => {
    void updateDiscordUsageStatus();
  }, DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS);
}
