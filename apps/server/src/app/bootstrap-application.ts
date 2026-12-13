import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import { AgentCoordinator } from "./agent-coordinator";
import { buildWorkerSystemPrompt, WorkerAgentCoordinator } from "./worker-agent-coordinator";
import { FileWorkerStore } from "./worker-store";
import { FileChannelSessionStateStore } from "./channel-session-state-store";
import { parseCliOptions } from "./cli-options";
import { loadConfig } from "./config";
import { ConversationInbox } from "./conversation-inbox";
import { resolveCredentials } from "./credentials";
import { createLogFilePath, createLogger, flushLogger } from "./logger";
import { collectModelsInUse } from "./model-configuration";
import { loadConversationSystemPrompt, loadPromptFile, PROACTIVITY_PROMPT_PATH } from "./prompt";
import { DEFAULT_PROFILE, loadProfile } from "./profile";
import { resolveStateDir } from "./runtime-paths";
import { createShutdownRunner } from "./shutdown";
import { migrateStateDirectories } from "./state-migration";
import { TaskCoordinator } from "./task-coordinator";
import { VoiceChatCoordinator } from "./voice-chat-coordinator";
import { SlackConversationRunner } from "./slack-conversation-runner";
import { DiscordAgent } from "@agents/discord/discord-agent";
import { createDiscordAgentTools } from "@agents/discord/discord-tools";
import { createWorkerTools } from "@agents/discord/tools/worker";
import { SlackAgent } from "@agents/slack/slack-agent";
import { SLACK_SURFACE_INSTRUCTIONS } from "@agents/slack/slack-prompt";
import { createSlackAgentTools } from "@agents/slack/slack-tools";
import { createAuthRequestTools } from "@agents/tools/auth-requests";
import { createSecretTools } from "@agents/tools/secrets";
import { createSiteLoginTools } from "@agents/tools/site-login";
import {
  createPiAgentFactory,
  createPiModelRuntime,
  ensureConfiguredModels,
  resolveConfiguredModel,
} from "@runtime/pi/pi-agent-runtime";
import { PiStandaloneSessionRunner } from "@runtime/pi/pi-standalone-session-runner";
import { createPiMinimalAgentFactory } from "@runtime/pi/pi-minimal-agent-factory";
import { resolveSkillAudienceCapabilities } from "@runtime/pi/skill-availability";
import { createPiCodingBackend } from "@modules/coding/infrastructure/pi/pi-coding-backend";
import {
  SiteLoginService,
  saveSiteLoginFromSecret,
} from "@modules/site-login/application/site-login-service";
import { isSiteLoginSecretFields } from "@modules/site-login/domain/site-login";
import { CdpSiteLoginBrowser } from "@modules/site-login/infrastructure/cdp-site-login-browser";
import { FileSiteLoginStore } from "@modules/site-login/infrastructure/file-site-login-store";
import { CodingBackendRegistry } from "@modules/coding/application/coding-backend-registry";
import { ensureBrowserDisplay } from "@runtime/browser/display";
import {
  agentBrowserProfileDirectory,
  createAgentBrowserEnvironment,
} from "@runtime/pi/agent-browser-mcp";
import { createWatchFetchTool } from "@runtime/pi/watch-fetch-tool";
import { createWatchGitHubApiTool } from "@runtime/pi/watch-github-tool";
import { runSandboxedCommand } from "@runtime/pi/user-shell-sandbox";
import type { ShellCommandOptions, ShellCommandResult } from "@runtime/pi/user-shell-sandbox";
import {
  hostHomeDirectory,
  hostShellEnvironment,
  resolveWorkerShell,
  runHostCommand,
} from "@runtime/pi/worker-shell";
import { PiSharedMemoryAgent } from "@runtime/pi/pi-shared-memory-agent";
import { PiUserMemoryAgent } from "@runtime/pi/pi-user-memory-agent";
import { PiVoiceTranscriptQueueSelector } from "@runtime/pi/pi-voice-transcript-queue-selector";
import { PiMemoryRelevanceFilter } from "@runtime/pi/pi-memory-relevance-filter";
import { PiWorkerResultTranslator } from "@runtime/pi/pi-worker-result-translator";
import { createEvalFeedbackObserver } from "@runtime/pi/session-eval-store";
import { createDiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import { resolveVoiceChatConfig } from "@modules/discord/application/voice-chat-config";
import { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";
import { FileDiscordAccessRuleStore } from "@modules/discord/infrastructure/file-discord-access-rule-store";
import { FileDiscordAccessRequestStore } from "@modules/discord/infrastructure/file-discord-access-request-store";
import { FileDiscordChannelLinkStore } from "@modules/discord/infrastructure/file-discord-channel-link-store";
import { FileDiscordChannelLinkRequestStore } from "@modules/discord/infrastructure/file-discord-channel-link-request-store";
import { FileDiscordChannelRuleStore } from "@modules/discord/infrastructure/file-discord-channel-rule-store";
import { FileDiscordDmAccessRequestStore } from "@modules/discord/infrastructure/file-discord-dm-access-request-store";
import { FileDiscordDmAccessStore } from "@modules/discord/infrastructure/file-discord-dm-access-store";
import { FileDiscordUserStore } from "@modules/discord/infrastructure/file-discord-user-store";
import { PathHostCommandProbe } from "@modules/host-tooling/infrastructure/path-host-command-probe";
import { SharedMemoryCoordinator } from "@modules/shared-memory/application/shared-memory-coordinator";
import { resolveSharedMemoryConfig } from "@modules/shared-memory/application/shared-memory-config";
import { MarkdownSharedMemoryStore } from "@modules/shared-memory/infrastructure/markdown-shared-memory-store";
import { createWebUiSharedMemoryAccessor } from "@modules/shared-memory/application/shared-memory-web-accessor";
import { ProactiveCheckInCoordinator } from "@modules/proactivity/application/proactive-check-in-coordinator";
import { ProactiveCoordinator } from "@modules/proactivity/application/proactive-coordinator";
import { resolveProactivityConfig } from "@modules/proactivity/application/proactive-config";
import { FileFollowUpStore } from "@modules/proactivity/infrastructure/file-follow-up-store";
import { FileProactiveCheckInStateStore } from "@modules/proactivity/infrastructure/file-proactive-check-in-state-store";
import { FileProactivePreferenceStore } from "@modules/proactivity/infrastructure/file-proactive-preference-store";
import { FileProactiveSignalStore } from "@modules/proactivity/infrastructure/file-proactive-signal-store";
import { PiSignalTitleGenerator } from "@modules/proactivity/infrastructure/pi-signal-title-generator";
import { SystemCheckInClock } from "@modules/proactivity/infrastructure/system-check-in-clock";
import { InitiativeCoordinator } from "@modules/initiative/application/initiative-coordinator";
import { resolveInitiativeConfig } from "@modules/initiative/application/initiative-config";
import { FileInitiativeGoalStore } from "@modules/initiative/infrastructure/file-initiative-goal-store";
import { FilePlannerStateStore } from "@modules/initiative/infrastructure/file-planner-state-store";
import { PiConversationTranscriptReader } from "@modules/initiative/infrastructure/pi-conversation-transcript-reader";
import { PiInitiativePlanner } from "@modules/initiative/infrastructure/pi-initiative-planner";
import { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import { UserMemoryCoordinator } from "@modules/user-memory/application/user-memory-coordinator";
import { resolveUserMemoryConfig } from "@modules/user-memory/application/user-memory-config";
import { createGetMonthlyUsageLimit } from "@modules/usage/application/get-monthly-usage-limit";
import { formatMonthlyUsageStatus } from "@modules/usage/application/format-monthly-usage-status";
import { resolveUsageProvider } from "@modules/usage/infrastructure/resolve-usage-provider";
import {
  resolveLogDirectory,
  resolveWebUiConfig,
  resolveWebUiStaticDirectory,
} from "@modules/webui/infrastructure/webui-config";
import { startWebUi } from "@modules/webui/infrastructure/elysia-webui-app";
import { PinoJsonlReader } from "@modules/webui/infrastructure/pino-jsonl-reader";
import { PiSessionReader } from "@modules/webui/infrastructure/pi-session-reader";
import { PiSkillReader } from "@modules/webui/infrastructure/pi-skill-reader";
import { PiToolUsageReader } from "@modules/webui/infrastructure/pi-tool-usage-reader";
import { ProactivityStoreReader } from "@modules/webui/infrastructure/proactivity-store-reader";
import { Sbv2Tts } from "@modules/tts/infrastructure/sbv2-tts";
import { SlackDigestDelivery } from "@modules/slack-digest/application/slack-digest-delivery";
import { resolveSlackDigestConfig } from "@modules/slack-digest/application/slack-digest-config";
import { FileSlackDigestSpool } from "@modules/slack-digest/infrastructure/file-slack-digest-spool";
import { WebSocketAsrClient } from "@modules/asr/infrastructure/websocket-asr-client";
import { FileScheduledTaskStore } from "@modules/scheduling/infrastructure/file-scheduled-task-store";
import { QuickJsWatchCheckRunner } from "@modules/scheduling/infrastructure/quickjs-watch-check-runner";
import { AuthRequestService } from "@modules/auth-requests/application/auth-request-service";
import {
  formatCancelledAuthRequest,
  formatConfirmedAuthRequest,
} from "@modules/auth-requests/application/auth-request-worker-message";
import {
  AUTH_VERIFY_TIMEOUT_SECONDS,
  summarizeAuthVerifyOutput,
} from "@modules/auth-requests/domain/auth-request";
import { FileAuthRequestStore } from "@modules/auth-requests/infrastructure/file-auth-request-store";
import { SecretService } from "@modules/secrets/application/secret-service";
import { FileSecretStore } from "@modules/secrets/infrastructure/file-secret-store";
import { FileSecretRequestStore } from "@modules/secrets/infrastructure/file-secret-request-store";
import { SlackThreadReplier } from "@modules/slack/application/slack-thread-replier";
import { slackConversationKey } from "@modules/slack/domain/slack-message";
import { SlackSocketModeGateway } from "@modules/slack/infrastructure/slack-socket-mode-gateway";
import { SlackWebApiClient } from "@modules/slack/infrastructure/slack-web-api-client";
import type { DiscordReactionEvent } from "@modules/discord/domain/discord-reaction";
import { accessScopeUserId, isOwnerAccessScope, parseAccessScope } from "@shared/access";
import { ensureUserEnvironment, resolveUserEnvironment } from "@shared/user-environment";

const DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS = 60 * 60 * 1_000;
const CHANNEL_CONTEXT_ROTATION_CHECK_INTERVAL_MS = 60 * 1_000;
const WORKER_IDLE_CHECK_INTERVAL_MS = 60 * 1_000;
const SCHEDULED_TASK_CHECK_INTERVAL_MS = 10 * 1_000;
const INITIATIVE_PLAN_CHECK_INTERVAL_MS = 60 * 1_000;
const PROACTIVE_CHECK_IN_INTERVAL_MS = 60 * 1_000;
const SHUTDOWN_TIMEOUT_MS = 20 * 1_000;

type WorkerCommandRunner = (
  command: string,
  options: ShellCommandOptions,
) => Promise<ShellCommandResult>;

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
  const userMemoryConfig = resolveUserMemoryConfig(config);
  await migrateStateDirectories({
    agentDir,
    stateDir,
    logger,
    extraDirectories:
      userMemoryConfig?.enabled === true && userMemoryConfig.directory === undefined
        ? ["user-memory"]
        : [],
  });
  const proactivityConfig = resolveProactivityConfig(config, stateDir);
  const initiativeConfig = resolveInitiativeConfig(config, stateDir, proactivityConfig.enabled);
  const systemPrompt = await loadConversationSystemPrompt({
    systemPromptFile: profile.systemPromptFile,
    ...(proactivityConfig.enabled ? { proactivityPromptFile: PROACTIVITY_PROMPT_PATH } : {}),
  });
  const voiceChatConfig = resolveVoiceChatConfig(config);
  const sharedMemoryConfig = resolveSharedMemoryConfig(config);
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
  const channelRuleStore = new FileDiscordChannelRuleStore(resolve(stateDir, "channel-rules"));
  const discordAccessRuleStore = new FileDiscordAccessRuleStore(
    resolve(stateDir, "discord-access.json"),
  );
  await discordAccessRuleStore.load();
  const discordAccessRequestStore = new FileDiscordAccessRequestStore(
    resolve(stateDir, "discord-access-requests.json"),
  );
  await discordAccessRequestStore.load();
  const discordDmAccessStore = new FileDiscordDmAccessStore(
    resolve(stateDir, "discord-dm-access.json"),
  );
  await discordDmAccessStore.load();
  const discordDmAccessRequestStore = new FileDiscordDmAccessRequestStore(
    resolve(stateDir, "discord-dm-access-requests.json"),
  );
  await discordDmAccessRequestStore.load();
  const discordChannelLinkStore = new FileDiscordChannelLinkStore(
    resolve(stateDir, "discord-channel-links.json"),
  );
  await discordChannelLinkStore.load();
  const discordChannelLinkRequestStore = new FileDiscordChannelLinkRequestStore(
    resolve(stateDir, "discord-channel-link-requests.json"),
  );
  await discordChannelLinkRequestStore.load();
  const discordAccessPolicy = createDiscordAccessPolicy(
    config.discord.access,
    ownerUserId,
    discordAccessRuleStore,
    (target) => discordChannelLinkStore.getLink(target)?.userId,
    () => discordService?.selfUserId,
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
  const modelRuntime = await createPiModelRuntime(agentDir);
  const providersInUse = new Set(modelsInUse.map((model) => model.provider));
  if (providersInUse.has("google") && !(await modelRuntime.checkAuth("google"))) {
    throw new Error("GEMINI_API_KEY is required");
  }
  await ensureConfiguredModels(modelRuntime, modelsInUse);
  for (const provider of providersInUse) {
    if (provider === "opencode-go" || provider === "google") continue;
    if (!(await modelRuntime.checkAuth(provider))) {
      throw new Error(
        `Configured Pi provider "${provider}" is missing credentials. Set "apiKey" (for example, "unused" for a local OpenAI-compatible server) in models.json or configure auth.json.`,
      );
    }
  }
  const workerResultTranslateConfig = config.llm.workerResultTranslate;
  const workerResultTranslator = workerResultTranslateConfig
    ? new PiWorkerResultTranslator(
        modelRuntime,
        resolveConfiguredModel(
          workerResultTranslateConfig.provider,
          workerResultTranslateConfig.model,
          modelRuntime,
        ),
        {
          targetLanguage: workerResultTranslateConfig.targetLanguage,
          form: workerResultTranslateConfig.form,
          timeoutMs: workerResultTranslateConfig.timeoutMs,
        },
      )
    : undefined;
  const initiativeModel = initiativeConfig.enabled
    ? resolveConfiguredModel(
        initiativeConfig.llm.provider,
        initiativeConfig.llm.model,
        modelRuntime,
      )
    : undefined;
  const initiativePlanner = initiativeModel
    ? new PiInitiativePlanner(modelRuntime, initiativeModel, initiativeConfig.llm.thinkingLevel)
    : undefined;
  const sessionRunner = new PiStandaloneSessionRunner({
    agentDir,
    logger,
    modelRuntime,
  });
  const classifierConfiguration = voiceChatConfig?.classifier;
  const classifierModel = classifierConfiguration
    ? modelRuntime.getModelOfType(
        "classifier",
        classifierConfiguration.provider,
        classifierConfiguration.model,
      )
    : undefined;
  if (classifierConfiguration && !classifierModel) {
    throw new Error(
      `Voice chat classifier model was not found: ${classifierConfiguration.provider}/${classifierConfiguration.model}`,
    );
  }
  const transcriptQueueSelector = classifierModel
    ? new PiVoiceTranscriptQueueSelector(modelRuntime, classifierModel)
    : undefined;
  const relevanceConfiguration = sharedMemoryConfig.enabled
    ? sharedMemoryConfig.relevance
    : undefined;
  const relevanceModel = relevanceConfiguration
    ? modelRuntime.getModelOfType(
        "classifier",
        relevanceConfiguration.provider,
        relevanceConfiguration.model,
      )
    : undefined;
  if (relevanceConfiguration && !relevanceModel) {
    throw new Error(
      `Shared memory relevance classifier model was not found: ${relevanceConfiguration.provider}/${relevanceConfiguration.model}`,
    );
  }
  const relevanceFilter =
    relevanceConfiguration && relevanceModel
      ? new PiMemoryRelevanceFilter(modelRuntime, relevanceModel, {
          threshold: relevanceConfiguration.threshold,
          timeoutMs: relevanceConfiguration.timeoutMs,
        })
      : undefined;
  const evalFeedbackObserver = createEvalFeedbackObserver({
    agentDir,
    accessPolicy: discordAccessPolicy,
    ownerUserId,
    logger,
    runTask: (work) => taskCoordinator.run(work),
  });
  const piAgentFactory = createPiAgentFactory({
    agentDir,
    characterName: profile.characterName,
    llm: config.llm,
    surfaceTextRewrite: config.llm.surfaceRewrite,
    skillsDirectories: profile.skillsDirectories,
    logger,
    modelRuntime,
    sessionMode,
    permissions: config.permissions,
    watchToolCatalog,
    onSessionCreated: (session, context) =>
      context.role.kind === "conversation"
        ? evalFeedbackObserver.observeSession(session, context)
        : undefined,
  });
  const voiceChatAgentFactory = voiceChatConfig?.llm
    ? createPiAgentFactory({
        agentDir,
        characterName: profile.characterName,
        llm: voiceChatConfig.llm,
        surfaceTextRewrite: config.llm.surfaceRewrite,
        skillsDirectories: profile.skillsDirectories,
        logger,
        modelRuntime,
        sessionMode,
        permissions: config.permissions,
      })
    : piAgentFactory;
  const slackLogger = logger.child({ component: "slack" });
  const slackApi =
    credentials.slackUserToken && credentials.slackAppToken
      ? new SlackWebApiClient(credentials.slackUserToken, credentials.slackAppToken)
      : undefined;
  const slackReplier = slackApi ? new SlackThreadReplier(slackApi, slackLogger) : undefined;
  const slackSystemPrompt = `${systemPrompt}\n\n${SLACK_SURFACE_INSTRUCTIONS}`;
  const slackConversationRunner =
    slackApi && slackReplier
      ? new SlackConversationRunner<SlackAgent>({
          logger: slackLogger,
          createAgent: (context) =>
            SlackAgent.create(piAgentFactory, context.message.channelId, slackSystemPrompt, {
              sessionKey: context.sessionKey ?? slackConversationKey(context.message),
              tools: (_toolContext, hooks) =>
                createSlackAgentTools({
                  replier: slackReplier,
                  getMessage: () => context.message,
                  onMessageSent: hooks.onMessageSent,
                }),
            }),
        })
      : undefined;
  let slackGateway = slackApi
    ? new SlackSocketModeGateway({ api: slackApi, logger: slackLogger })
    : undefined;
  let discordService!: DiscordJsService;
  let agentCoordinator!: AgentCoordinator;
  let sharedMemoryCoordinator: SharedMemoryCoordinator | undefined;
  const codingBackends = new CodingBackendRegistry([
    createPiCodingBackend({
      agentDir,
      logger,
      runner: sessionRunner,
      model: resolveConfiguredModel(config.llm.provider, config.llm.model, modelRuntime),
      ...(config.llm.thinkingLevel ? { thinkingLevel: config.llm.thinkingLevel } : {}),
    }),
  ]);
  let workerAgentCoordinator!: WorkerAgentCoordinator;
  // Why: verification runs after the request record is gone, so the worker's runner is remembered here.
  const workerCommandRunners = new Map<string, WorkerCommandRunner>();
  const siteLoginStore = new FileSiteLoginStore(agentDir);
  const browserDisplay = await ensureBrowserDisplay().catch((error: unknown) => {
    logger.warn(
      { err: error, event: "browser_display_unavailable" },
      "The headful browser display is unavailable; browser sessions will run headless. Install Xvfb and restart Klein to enable headful browsing.",
    );
    return undefined;
  });
  const secretService = new SecretService({
    secrets: new FileSecretStore(agentDir, logger),
    requests: new FileSecretRequestStore(resolve(stateDir, "secret-requests.json")),
    siteLogin: {
      claims: (request) => isSiteLoginSecretFields(request.fields),
      save: (request, values, updatedAt) =>
        saveSiteLoginFromSecret(
          siteLoginStore,
          request.userId,
          request.service,
          values,
          updatedAt,
          new Date(),
        ),
    },
    onResolved: async (request, outcome) => {
      const scope = parseAccessScope(request.accessScope);
      if (!scope) return;
      const sent = await workerAgentCoordinator.send(
        {
          conversationKey: { kind: "discord", channelId: request.channelId },
          accessScope: scope,
        },
        request.workerId,
        outcome === "saved"
          ? isSiteLoginSecretFields(request.fields)
            ? `Login "${request.label}" (${request.service}) was saved. Use site_login to use it; the credentials stay out of shell commands and this conversation.`
            : `Secret "${request.label}" (${request.service}) was saved. Use secret_list to confirm it and secret_run to use it.`
          : `Secret "${request.label}" (${request.service}) input was cancelled. Use secret_request to ask again if needed.`,
      );
      if (!sent) {
        logger.info(
          {
            event: "secret_request_worker_unavailable",
            requestId: request.requestId,
            workerId: request.workerId,
          },
          "The worker for a secret request is no longer available",
        );
      }
    },
    logger,
  });
  await secretService.load();
  const authRequestService = new AuthRequestService({
    requests: new FileAuthRequestStore(resolve(stateDir, "auth-requests.json")),
    verify: async (request) => {
      if (request.verify === undefined) return { kind: "not-configured" };
      const runCommand = workerCommandRunners.get(request.workerId);
      if (!runCommand) {
        return {
          kind: "unavailable",
          reason: "the worker that asked for this login is no longer running",
        };
      }
      try {
        const result = await runCommand(request.verify, {
          timeoutSeconds: AUTH_VERIFY_TIMEOUT_SECONDS,
        });
        const output = summarizeAuthVerifyOutput(result.output);
        return result.exitCode === 0 ? { kind: "verified", output } : { kind: "failed", output };
      } catch (error) {
        logger.warn(
          {
            err: error,
            event: "auth_request_verify_unavailable",
            requestId: request.requestId,
            workerId: request.workerId,
          },
          "Failed to run an auth verification command",
        );
        return {
          kind: "unavailable",
          reason:
            error instanceof Error && error.message.startsWith("timeout:")
              ? `the command did not finish within ${AUTH_VERIFY_TIMEOUT_SECONDS} seconds`
              : "the command could not be run in the worker's shell",
        };
      }
    },
    onResolved: async (request, resolution) => {
      const scope = parseAccessScope(request.accessScope);
      if (!scope) return;
      const sent = await workerAgentCoordinator.send(
        {
          conversationKey: { kind: "discord", channelId: request.channelId },
          accessScope: scope,
        },
        request.workerId,
        resolution.kind === "confirmed"
          ? formatConfirmedAuthRequest(request, resolution.verification)
          : formatCancelledAuthRequest(request),
      );
      if (!sent) {
        logger.info(
          {
            event: "auth_request_worker_unavailable",
            requestId: request.requestId,
            workerId: request.workerId,
          },
          "The worker for an auth request is no longer available",
        );
      }
    },
    logger,
  });
  await authRequestService.load();
  workerAgentCoordinator = new WorkerAgentCoordinator({
    factory: piAgentFactory,
    systemPrompt: buildWorkerSystemPrompt({
      preferEnglishResult: workerResultTranslateConfig !== undefined,
    }),
    logger,
    store: new FileWorkerStore(resolve(stateDir, "workers")),
    taskCoordinator,
    hasOwnedWatches: async ({ id, conversationKey, accessScope }) => {
      const scope = parseAccessScope(accessScope);
      if (!scope) return false;
      const watches = await scheduledTaskStore.listForScope(
        "watch",
        conversationKey.channelId,
        scope,
      );
      return watches.some((watch) => watch.ownerWorkerId === id);
    },
    createTools: (conversationKey, accessScope, workerId, toolContext) => {
      const ownerRequester =
        ownerUserId && isOwnerAccessScope(accessScope, ownerUserId)
          ? { userId: ownerUserId }
          : undefined;
      const workerTools = createWorkerTools(
        discordService,
        conversationKey.channelId,
        accessScope,
        workerId,
        scheduledTaskStore,
        watchCheckRunner,
        ownerRequester,
        toolContext.analyzeImage,
        ownerRequester ? codingBackends : undefined,
        { users: discordUserDirectory, profiles: discordService },
      );
      const workerUserId = accessScopeUserId(accessScope);
      if (!workerUserId) return workerTools;
      const workerEnvironment = ensureUserEnvironment(
        resolveUserEnvironment(agentDir, workerUserId),
      );
      const workerShell = resolveWorkerShell({
        role: { kind: "worker", workerId },
        ownerFeaturesAllowed: ownerRequester !== undefined,
        environment: workerEnvironment,
        homeDirectory: hostHomeDirectory(),
      });
      const runCommand: WorkerCommandRunner = (command, options) =>
        workerShell?.kind === "host"
          ? runHostCommand(workerShell.homeDirectory, command, options)
          : runSandboxedCommand(workerEnvironment, command, options);
      workerCommandRunners.set(workerId, runCommand);
      const siteLoginService = new SiteLoginService({
        logins: siteLoginStore,
        browser: new CdpSiteLoginBrowser({
          environment: createAgentBrowserEnvironment(
            workerUserId,
            agentBrowserProfileDirectory(workerEnvironment),
            browserDisplay?.display,
          ),
        }),
        logger,
      });
      return [
        ...workerTools,
        ...createSecretTools({
          requests: discordService,
          secrets: secretService,
          userId: workerUserId,
          channelId: conversationKey.channelId,
          accessScope,
          workerId,
          runCommand,
        }),
        ...createAuthRequestTools({
          requests: discordService,
          userId: workerUserId,
          channelId: conversationKey.channelId,
          accessScope,
          workerId,
        }),
        ...createSiteLoginTools({ logins: siteLoginService, userId: workerUserId }),
      ];
    },
    onResult: (delivery) =>
      agentCoordinator.deliverWorkerResult(
        delivery.conversationKey,
        delivery.accessScope,
        delivery.result,
      ),
    onWorkerClosed: async ({ id, conversationKey, accessScope }) => {
      workerCommandRunners.delete(id);
      await agentCoordinator.releaseWorkerSchedules({ id, conversationKey, accessScope });
      const scope = parseAccessScope(accessScope);
      if (!scope) return;
      const watches = await scheduledTaskStore.listForScope(
        "watch",
        conversationKey.channelId,
        scope,
      );
      for (const watch of watches) {
        if (watch.ownerWorkerId !== id) continue;
        const { ownerWorkerId: _ownerWorkerId, ...rest } = watch;
        await scheduledTaskStore.update(rest);
      }
    },
  });
  const proactivePreferenceStore = new FileProactivePreferenceStore(
    proactivityConfig.preferencesDirectory,
  );
  const proactiveFollowUpStore = new FileFollowUpStore(proactivityConfig.followUpDirectory);
  const proactiveSignalStore = new FileProactiveSignalStore(proactivityConfig.signalDirectory);
  let initiativeCoordinator: InitiativeCoordinator | undefined;
  const signalTitleLlm = initiativeConfig.enabled ? initiativeConfig.llm : config.llm;
  const proactiveCoordinator = proactivityConfig.enabled
    ? new ProactiveCoordinator({
        preferenceStore: proactivePreferenceStore,
        followUpStore: proactiveFollowUpStore,
        signalStore: proactiveSignalStore,
        scheduledTaskStore,
        workers: workerAgentCoordinator,
        defaults: proactivityConfig.defaults,
        titleGenerator: new PiSignalTitleGenerator(
          modelRuntime,
          resolveConfiguredModel(signalTitleLlm.provider, signalTitleLlm.model, modelRuntime),
        ),
        onSignalSurfaced: async (signal, _mode, now) => {
          if (signal.source.kind !== "goal" || signal.source.ref === undefined) return;
          await initiativeCoordinator?.markResultDelivered(signal.source.ref, now);
        },
        logger,
      })
    : undefined;
  const initiativeGoalStore = initiativeConfig.enabled
    ? new FileInitiativeGoalStore(initiativeConfig.goalsDirectory)
    : undefined;
  const initiativePlannerStateStore = initiativeConfig.enabled
    ? new FilePlannerStateStore(initiativeConfig.plannerStateDirectory)
    : undefined;
  initiativeCoordinator =
    initiativeConfig.enabled &&
    initiativePlanner &&
    initiativeGoalStore &&
    initiativePlannerStateStore &&
    proactiveCoordinator
      ? new InitiativeCoordinator({
          config: initiativeConfig,
          goalStore: initiativeGoalStore,
          plannerStateStore: initiativePlannerStateStore,
          channelStateStore: channelSessionStateStore,
          transcriptReader: new PiConversationTranscriptReader(agentDir),
          preferenceStore: proactivePreferenceStore,
          planner: initiativePlanner,
          proactive: proactiveCoordinator,
          workers: workerAgentCoordinator,
          operatingState: discordOperatingState,
          ...(userMemoryStore ? { userMemoryStore } : {}),
          getChannelLocation: (channelId) => discordService.getChannelLocation(channelId),
          getSharedMemory: (location) =>
            sharedMemoryCoordinator?.getContext(location) ?? Promise.resolve(undefined),
          ...(ownerUserId ? { ownerUserId } : {}),
          logger,
        })
      : undefined;
  if (initiativeConfig.enabled && !initiativeCoordinator) {
    logger.warn(
      { event: "initiative_disabled_missing_dependencies" },
      "Initiative is enabled but its dependencies are unavailable",
    );
  }
  const createDiscordAgent = (
    channelId: string,
    sessionKey: string,
    handoffContext?: string,
    accessScope?: string,
  ) => {
    const ownerFeaturesAllowed = isOwnerAccessScope(accessScope, ownerUserId);
    const scope = parseAccessScope(accessScope);
    const hostCommandProbe = ownerFeaturesAllowed
      ? new PathHostCommandProbe(hostShellEnvironment(process.env, hostHomeDirectory()).PATH)
      : undefined;
    return DiscordAgent.create(piAgentFactory, channelId, systemPrompt, {
      accessScope: scope,
      handoffContext,
      ownerFeaturesAllowed,
      ownerUserId,
      sessionKey,
      tools: (toolContext, hooks) =>
        createDiscordAgentTools({
          accessScope: scope,
          analyzeImage: toolContext.analyzeImage,
          channelApi: discordService,
          channelId,
          discordUserDirectory,
          hostCommandProbe,
          ownerFeaturesAllowed,
          ownerUserId,
          requesterUserId: toolContext.requesterId,
          scheduledTaskStore,
          sessionFilePath: toolContext.sessionFilePath,
          tts,
          userMemoryStore,
          watchCheckRunner,
          workers: workerAgentCoordinator,
          promiseGuard: { mode: proactivityConfig.promiseGuard, logger },
          ...(proactiveCoordinator ? { proactive: proactiveCoordinator } : {}),
          ...(initiativeCoordinator ? { initiative: initiativeCoordinator } : {}),
          onMessageSent: hooks.onMessageSent,
        }),
    });
  };
  const userMemoryCoordinator =
    userMemoryConfig?.enabled === true && userMemoryStore && userMemoryDirectory
      ? new UserMemoryCoordinator({
          store: userMemoryStore,
          processor: new PiUserMemoryAgent({
            directory: userMemoryDirectory,
            factory: createPiMinimalAgentFactory({
              runner: sessionRunner,
              model: resolveConfiguredModel(
                userMemoryConfig.llm.provider,
                userMemoryConfig.llm.model,
                modelRuntime,
              ),
              cwd: userMemoryDirectory,
              ...(userMemoryConfig.llm.thinkingLevel
                ? { thinkingLevel: userMemoryConfig.llm.thinkingLevel }
                : {}),
            }),
          }),
          logger,
          taskCoordinator,
        })
      : undefined;
  const voiceChatCoordinator =
    voiceSystemPrompt === undefined
      ? undefined
      : new VoiceChatCoordinator({
          createVoiceChatAgent: (channelId, sessionKey, speak) =>
            DiscordAgent.create(voiceChatAgentFactory, channelId, voiceSystemPrompt, {
              sessionKey,
              tools: (toolContext) =>
                createDiscordAgentTools({
                  analyzeImage: toolContext.analyzeImage,
                  channelApi: discordService,
                  channelId,
                  discordUserDirectory,
                  ownerFeaturesAllowed: false,
                  requesterUserId: toolContext.requesterId,
                  sessionFilePath: toolContext.sessionFilePath,
                  speak,
                  userMemoryStore,
                  watchCheckRunner,
                  workers: workerAgentCoordinator,
                }),
            }),
          logger,
          discordUserDirectory,
          transcriptQueueSelector,
          userMemoryCoordinator,
        });
  discordService = new DiscordJsService(
    credentials.discordBotToken,
    discordAccessPolicy,
    logger,
    discordOperatingState,
    voiceChatConfig && voiceChatCoordinator
      ? {
          asr: new WebSocketAsrClient(voiceChatConfig.asrServerUrl),
          characterName: profile.characterName,
          conversationFactory: voiceChatCoordinator,
          language: voiceChatConfig.language,
          tts,
        }
      : undefined,
    channelRuleStore,
    discordAccessRuleStore,
    ownerUserId,
    discordAccessRequestStore,
    {
      enableReactions: true,
      channelLinkStore: discordChannelLinkStore,
      channelLinkRequestStore: discordChannelLinkRequestStore,
      dmAccessStore: discordDmAccessStore,
      dmAccessRequestStore: discordDmAccessRequestStore,
      secrets: secretService,
      authRequests: authRequestService,
    },
  );
  const memorySessionId = `memory-${randomUUID()}`;
  sharedMemoryCoordinator = sharedMemoryConfig.enabled
    ? new SharedMemoryCoordinator({
        store: new MarkdownSharedMemoryStore(sharedMemoryConfig.directory),
        idleSeconds: sharedMemoryConfig.idleSeconds,
        logger,
        maxBatchAgeSeconds: sharedMemoryConfig.maxBatchAgeSeconds,
        maxBatchMessages: sharedMemoryConfig.maxBatchMessages,
        processor: new PiSharedMemoryAgent({
          directory: sharedMemoryConfig.directory,
          sessionId: memorySessionId,
          createFactory: (directory) =>
            createPiMinimalAgentFactory({
              runner: sessionRunner,
              model: resolveConfiguredModel(
                sharedMemoryConfig.llm.provider,
                sharedMemoryConfig.llm.model,
                modelRuntime,
              ),
              cwd: directory,
              ...(sharedMemoryConfig.llm.thinkingLevel
                ? { thinkingLevel: sharedMemoryConfig.llm.thinkingLevel }
                : {}),
            }),
        }),
        taskCoordinator,
        ...(relevanceConfiguration && relevanceFilter
          ? {
              relevance: {
                filter: relevanceFilter,
                maxCandidates: relevanceConfiguration.maxCandidates,
                mode: relevanceConfiguration.mode,
              },
            }
          : {}),
      })
    : undefined;
  agentCoordinator = new AgentCoordinator({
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
      ? new ProactiveCheckInCoordinator({
          config: proactivityConfig.checkIns,
          stateStore: new FileProactiveCheckInStateStore(
            resolve(stateDir, "proactive/check-ins.json"),
          ),
          clock: new SystemCheckInClock(),
          operatingState: discordOperatingState,
          channelApi: discordService,
          ownerUserId,
          listBotChannels: async () => {
            const selfUserId = discordService.selfUserId;
            if (!selfUserId) return [];
            const seen = new Set<string>();
            const channels: { readonly channelId: string; readonly channelName?: string }[] = [];
            for (const link of discordChannelLinkStore.listAllLinks()) {
              if (link.userId !== selfUserId) continue;
              const channelId = link.threadId ?? link.channelId;
              if (seen.has(channelId)) continue;
              seen.add(channelId);
              let channelName: string | undefined;
              try {
                channelName = (await discordService.getChannelLocation(channelId)).channelName;
              } catch {
                channelName = undefined;
              }
              channels.push({ channelId, ...(channelName ? { channelName } : {}) });
            }
            return channels;
          },
          promptEvent: (input) => agentCoordinator.promptEvent(input),
          logger,
        })
      : undefined;
  const usageProvider = resolveUsageProvider({
    agentDirectory: agentDir,
    provider: config.llm.provider,
    openCodeGoApiKey: credentials.openCodeGoApiKey,
  });
  const getMonthlyUsageLimit = usageProvider
    ? createGetMonthlyUsageLimit(usageProvider)
    : undefined;
  const updateDiscordUsageStatus = async (): Promise<void> => {
    try {
      if (!getMonthlyUsageLimit) return;
      const monthly = await getMonthlyUsageLimit();
      discordService.setActivity(formatMonthlyUsageStatus(monthly));
    } catch (error) {
      logger.warn(
        { err: error, event: "discord_usage_status_update_failed" },
        "Failed to update Discord usage status",
      );
    }
  };
  const webUiConfig = resolveWebUiConfig(config);
  const webUiMemory = createWebUiSharedMemoryAccessor(sharedMemoryCoordinator);
  const webUi = webUiConfig.enabled
    ? await startWebUi({
        displayName: profile.displayName,
        host: webUiConfig.host,
        logger,
        memory: webUiMemory,
        memoryEditor: webUiMemory,
        userMemory: userMemoryStore,
        userMemoryEditor: userMemoryStore,
        channelNames: {
          read: () => channelSessionStateStore.listChannelNames(),
        },
        guildNames: {
          read: async () => discordService.listGuildNames(),
        },
        piSessions: new PiSessionReader(agentDir, {
          read: () => channelSessionStateStore.listChannelNames(),
        }),
        pinoLogs: new PinoJsonlReader(logDirectory),
        toolUsage: new PiToolUsageReader(agentDir),
        skills: new PiSkillReader({
          profile: config.profile ?? DEFAULT_PROFILE,
          skillsDirectories: profile.skillsDirectories,
          agentDirectory: agentDir,
          capabilities: resolveSkillAudienceCapabilities(
            config.permissions,
            ownerUserId !== undefined,
          ),
        }),
        ...(proactivityConfig.enabled
          ? {
              proactivity: new ProactivityStoreReader({
                preferenceStore: proactivePreferenceStore,
                followUpStore: proactiveFollowUpStore,
                signalStore: proactiveSignalStore,
                ...(initiativeGoalStore ? { goalStore: initiativeGoalStore } : {}),
              }),
            }
          : {}),
        port: webUiConfig.port,
        staticDirectory: resolveWebUiStaticDirectory(),
        cloudflaredEnabled: webUiConfig.cloudflaredEnabled,
        tunnelToken: credentials.tunnelToken,
      })
    : undefined;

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
    runSlackDigestDelivery();
  }, SCHEDULED_TASK_CHECK_INTERVAL_MS);
  initiativePlanInterval = setInterval(runInitiativePlan, INITIATIVE_PLAN_CHECK_INTERVAL_MS);
  proactiveCheckInInterval = setInterval(runProactiveCheckIns, PROACTIVE_CHECK_IN_INTERVAL_MS);
  await updateDiscordUsageStatus();
  usageStatusInterval = setInterval(() => {
    void updateDiscordUsageStatus();
  }, DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS);
}
