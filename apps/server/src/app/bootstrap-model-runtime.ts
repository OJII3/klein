import type { Logger } from "pino";

import { collectModelsInUse } from "./model-configuration";
import { createEvalFeedbackObserver } from "@runtime/pi/session-eval-store";
import {
  createPiAgentFactory,
  createPiModelRuntime,
  ensureConfiguredModels,
  resolveConfiguredModel,
} from "@runtime/pi/pi-agent-runtime";
import { PiStandaloneSessionRunner } from "@runtime/pi/pi-standalone-session-runner";
import { PiVoiceTranscriptQueueSelector } from "@modules/discord/infrastructure/pi/pi-voice-transcript-queue-selector";
import { PiMemoryRelevanceFilter } from "@modules/shared-memory/infrastructure/pi/pi-memory-relevance-filter";
import { PiWorkerResultTranslator } from "@runtime/pi/pi-worker-result-translator";
import { PiInitiativePlanner } from "@modules/initiative/infrastructure/pi/pi-initiative-planner";
import type { AppConfig } from "./config-schema";
import type { CliOptions } from "./cli-options";
import type { LoadedProfile } from "./profile";
import type { TaskCoordinator } from "@shared/contracts/task-coordinator";
import type { WatchToolCatalog } from "@modules/scheduling/ports/watch-tool";
import type { SharedMemoryConfig } from "@modules/shared-memory/application/shared-memory-config";
import type { ResolvedInitiativeConfig } from "@modules/initiative/application/initiative-config";
import type { createDiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import type { resolveVoiceChatConfig } from "@modules/discord/application/voice-chat-config";
import type { BrowserDisplay } from "@runtime/browser/display";

export type PiModelRuntime = Awaited<ReturnType<typeof createPiModelRuntime>>;
export type PiAgentFactory = ReturnType<typeof createPiAgentFactory>;

export interface ModelRuntimeDependencies {
  readonly agentDir: string;
  readonly characterName: string;
  readonly llm: AppConfig["llm"];
  readonly skillsDirectories: LoadedProfile["skillsDirectories"];
  readonly logger: Logger;
  readonly sessionMode: CliOptions["sessionMode"];
  readonly permissions: AppConfig["permissions"];
  readonly modelsInUse: ReturnType<typeof collectModelsInUse>;
  readonly voiceChatConfig: ReturnType<typeof resolveVoiceChatConfig>;
  readonly sharedMemoryConfig: SharedMemoryConfig;
  readonly initiativeConfig: ResolvedInitiativeConfig;
  readonly discordAccessPolicy: ReturnType<typeof createDiscordAccessPolicy>;
  readonly ownerUserId: string | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly taskCoordinator: TaskCoordinator;
  readonly watchToolCatalog: WatchToolCatalog;
  readonly resolveBrowserDisplay: () => Promise<BrowserDisplay>;
}

export async function createModelRuntime(dependencies: ModelRuntimeDependencies) {
  const {
    agentDir,
    characterName,
    llm,
    skillsDirectories,
    logger,
    sessionMode,
    permissions,
    modelsInUse,
    voiceChatConfig,
    sharedMemoryConfig,
    initiativeConfig,
    discordAccessPolicy,
    ownerUserId,
    environment,
    taskCoordinator,
    watchToolCatalog,
    resolveBrowserDisplay,
  } = dependencies;

  const modelRuntime = await createPiModelRuntime(agentDir);
  const providersInUse = new Set(modelsInUse.map((model) => model.provider));
  if (providersInUse.has("google") && !(await modelRuntime.checkAuth("google"))) {
    throw new Error("GEMINI_API_KEY is required");
  }
  await ensureConfiguredModels(modelRuntime, modelsInUse);
  for (const provider of providersInUse) {
    if (provider === "opencode-go" || provider === "openkodo" || provider === "google") continue;
    if (!(await modelRuntime.checkAuth(provider))) {
      throw new Error(
        `Configured Pi provider "${provider}" is missing credentials. Set "apiKey" (for example, "unused" for a local OpenAI-compatible server) in models.json or configure auth.json.`,
      );
    }
  }
  const workerResultTranslateConfig = llm.workerResultTranslate;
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
  const relevanceImageModel = relevanceConfiguration?.image
    ? modelRuntime.getModelOfType(
        "classifier",
        relevanceConfiguration.image.provider,
        relevanceConfiguration.image.model,
      )
    : undefined;
  if (relevanceConfiguration?.image && !relevanceImageModel) {
    throw new Error(
      `Shared memory relevance image classifier model was not found: ${relevanceConfiguration.image.provider}/${relevanceConfiguration.image.model}`,
    );
  }
  if (relevanceImageModel && !relevanceImageModel.input.includes("image")) {
    throw new Error(
      `Shared memory relevance image classifier model does not support image input: ${relevanceImageModel.provider}/${relevanceImageModel.id}`,
    );
  }
  const relevanceFilter =
    relevanceConfiguration && relevanceModel
      ? new PiMemoryRelevanceFilter(modelRuntime, relevanceModel, {
          threshold: relevanceConfiguration.threshold,
          timeoutMs: relevanceConfiguration.timeoutMs,
          ...(relevanceImageModel ? { imageModel: relevanceImageModel } : {}),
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
    characterName,
    llm,
    workerLlm: llm.worker,
    surfaceTextRewrite: llm.surfaceRewrite,
    skillsDirectories,
    logger,
    modelRuntime,
    sessionMode,
    permissions,
    environment,
    watchToolCatalog,
    resolveBrowserDisplay,
    onSessionCreated: (session, context) =>
      context.role.kind === "conversation"
        ? evalFeedbackObserver.observeSession(session, context)
        : undefined,
  });
  const voiceChatAgentFactory = voiceChatConfig?.llm
    ? createPiAgentFactory({
        agentDir,
        characterName,
        llm: voiceChatConfig.llm,
        surfaceTextRewrite: llm.surfaceRewrite,
        skillsDirectories,
        logger,
        modelRuntime,
        sessionMode,
        permissions,
        environment,
        resolveBrowserDisplay,
      })
    : piAgentFactory;

  return {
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
  };
}
