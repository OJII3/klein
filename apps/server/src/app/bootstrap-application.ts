import { AgentCoordinator } from "./agent-coordinator";
import { createApplicationShutdown, startApplicationRuntime } from "./application-lifecycle";
import { loadBootstrapEnvironment, type BootstrapProcessInput } from "./bootstrap-environment";
import { createApplicationPeriodicScheduler } from "./bootstrap-jobs";
import { createSlackDigestRuntime } from "./bootstrap-slack-digest";
import { createApplicationStores } from "./bootstrap-stores";
import { createDiscordOperatingLifecycle } from "./discord-operating-lifecycle";
import { createLateRef } from "./bootstrap-late-ref";
import { createModelRuntime } from "./bootstrap-model-runtime";
import { createSlackRuntime } from "./bootstrap-slack";
import { createWorkerRuntime } from "./bootstrap-worker";
import { createMemoryRuntime } from "./bootstrap-memory";
import { createProactivityRuntime, createProactiveCheckInRuntime } from "./bootstrap-proactivity";
import { createDiscordRuntime } from "./bootstrap-discord";
import { createWebUiRuntime } from "./bootstrap-webui";
import { createDiscordUsageRuntime } from "./bootstrap-usage";
import { flushLogger } from "./logger";
import { createShutdownRunner } from "./shutdown";
import { BrowserDisplayManager, type BrowserDisplayOptions } from "@runtime/browser/display";
import { createDiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import type { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";

const SHUTDOWN_TIMEOUT_MS = 20 * 1_000;

export async function bootstrapApplication(input: BootstrapProcessInput): Promise<void> {
  const browserDisplayManager = new BrowserDisplayManager();
  try {
    await runApplication(input, browserDisplayManager);
  } catch (error) {
    await browserDisplayManager.shutdown();
    throw error;
  }
}

async function runApplication(
  input: BootstrapProcessInput,
  browserDisplayManager: BrowserDisplayManager,
): Promise<void> {
  const {
    sessionMode,
    config,
    slackDigestConfig,
    profile,
    logDirectory,
    logger,
    agentDir,
    stateDir,
    userMemoryConfig,
    proactivityConfig,
    initiativeConfig,
    systemPrompt,
    voiceChatConfig,
    sharedMemoryConfig,
    modelsInUse,
    credentials,
    ownerUserId,
    voiceSystemPrompt,
    environment: environmentVariables,
  } = await loadBootstrapEnvironment(input);

  const operatingState = createDiscordOperatingLifecycle();
  const stores = await createApplicationStores({
    agentDir,
    stateDir,
    ownerUserId,
    logger,
    ttsConfig: config.features.tts,
    userMemoryConfig,
    environment: environmentVariables,
  });
  const {
    taskCoordinator,
    conversationInbox,
    tts,
    discordUserDirectory,
    channelSessionStateStore,
    scheduledTaskStore,
    location,
    map,
    watchToolCatalog,
    watchCheckRunner,
    channelRuleStore,
    discordAccessRuleStore,
    discordAccessRequestStore,
    discordDmAccessStore,
    discordDmAccessRequestStore,
    discordChannelLinkStore,
    discordChannelLinkRequestStore,
    userMemoryDirectory,
    userMemoryStore,
  } = stores;

  const discordRef = createLateRef<DiscordJsService>("discordService");
  const discordAccessPolicy = createDiscordAccessPolicy(
    config.discord.access,
    ownerUserId,
    discordAccessRuleStore,
    (target) => discordChannelLinkStore.getLink(target)?.userId,
    () => discordRef.peek()?.selfUserId,
    (userId) => discordDmAccessStore.get(userId),
  );

  const browserDisplayOptions: BrowserDisplayOptions =
    environmentVariables.DISPLAY !== undefined
      ? { configuredDisplay: environmentVariables.DISPLAY }
      : {};
  const resolveBrowserDisplay = () => browserDisplayManager.ensure(browserDisplayOptions);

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
    environment: environmentVariables,
    taskCoordinator,
    watchToolCatalog,
    resolveBrowserDisplay,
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
  const browserDisplay = await resolveBrowserDisplay().catch((error: unknown) => {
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
    environment: environmentVariables,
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
    discordOperatingState: operatingState.status,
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
    operatingState: operatingState.control,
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
    operatingState: operatingState.status,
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

  const slackDigestDelivery = createSlackDigestRuntime({
    slackDigestConfig,
    ownerUserId,
    operatingStatus: operatingState.status,
    promptEvent: (promptInput) => agentCoordinator.promptEvent(promptInput),
    logger,
  });

  const proactiveCheckInCoordinator = createProactiveCheckInRuntime({
    proactivityConfig,
    stateDir,
    discordOperatingState: operatingState.status,
    discordService,
    discordChannelLinkStore,
    ownerUserId,
    agentCoordinator,
    logger,
  });

  const { updateDiscordUsageStatus } = createDiscordUsageRuntime({
    agentDirectory: agentDir,
    provider: config.llm.provider,
    openCodeGoApiKey: credentials.openCodeGoApiKey,
    openKodoApiKey: credentials.openKodoApiKey,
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
    environment: environmentVariables,
    proactivityEnabled: proactivityConfig.enabled,
    proactivePreferenceStore,
    proactiveFollowUpStore,
    proactiveSignalStore,
    initiativeGoalStore,
    location,
  });

  const scheduler = createApplicationPeriodicScheduler({
    logger,
    taskCoordinator,
    agentCoordinator,
    workerAgentCoordinator,
    initiativeCoordinator,
    proactiveCheckInCoordinator,
    slackDigestDelivery,
    updateDiscordUsageStatus,
  });

  const shutdown = createApplicationShutdown({
    logger,
    scheduler,
    webUi,
    getSlackGateway: () => slackGateway,
    slackConversationRunner,
    discordService,
    workerAgentCoordinator,
    sharedMemoryCoordinator,
    userMemoryCoordinator,
    taskCoordinator,
    agentCoordinator,
    browserDisplayManager,
    evalFeedbackObserver,
    discordUserDirectory,
    flushLogs: () => flushLogger(logger),
  });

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
    const startup = await startApplicationRuntime({
      logger,
      operatingStatus: operatingState.status,
      workerAgentCoordinator,
      discordService,
      agentCoordinator,
      evalFeedbackObserver,
      slackGateway,
      slackConversationRunner,
    });
    slackGateway = startup.slackGateway;
  } catch (error) {
    logger.fatal({ err: error, event: "startup_failed" }, "Klein failed to start");
    await runShutdown("startup_failed", 1);
    throw error;
  }

  scheduler.start();
  await updateDiscordUsageStatus();
}
