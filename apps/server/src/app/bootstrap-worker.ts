import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { Logger } from "pino";

import {
  buildWorkerSystemPrompt,
  WorkerAgentCoordinator,
  type ClosedWorker,
  type WorkerDelivery,
} from "./worker-agent-coordinator";
import { FileWorkerStore } from "./worker-store";
import { createLateRef } from "./bootstrap-late-ref";
import { createWorkerTools } from "@agents/discord/tools/worker";
import { createAuthRequestTools } from "@agents/tools/auth-requests";
import { createSecretTools } from "@agents/tools/secrets";
import { createSiteLoginTools } from "@agents/tools/site-login";
import { createAgentBrowserEnvironment } from "@klein/pi-agent-browser-mcp";
import { createPiCodingBackend } from "@modules/coding/infrastructure/pi/pi-coding-backend";
import { CodingBackendRegistry } from "@modules/coding/application/coding-backend-registry";
import {
  SiteLoginService,
  saveSiteLoginFromSecret,
} from "@modules/site-login/application/site-login-service";
import { isSiteLoginSecretFields } from "@modules/site-login/domain/site-login";
import { CdpSiteLoginBrowser } from "@modules/site-login/infrastructure/cdp-site-login-browser";
import { NodeSha1Hasher } from "@modules/site-login/infrastructure/node-sha1-hasher";
import { FileSiteLoginStore } from "@modules/site-login/infrastructure/file-site-login-store";
import {
  agentBrowserProfileDirectory,
  agentBrowserSessionName,
} from "@runtime/pi/agent-browser-mcp";
import {
  runHostCommand,
  runSandboxedCommand,
  type ShellCommandOptions,
  type ShellCommandResult,
} from "@klein/pi-sandboxed-shell";
import {
  hostHomeDirectory,
  resolveWorkerShell,
  workerSandboxCommandOptions,
} from "@runtime/pi/worker-shell";
import { resolveConfiguredModel } from "@runtime/pi/pi-agent-runtime";
import { deletePiSessionDirectory } from "@runtime/pi/pi-session-manager";
import type { AppConfig } from "./config-schema";
import type { TaskCoordinator } from "@shared/contracts/task-coordinator";
import { accessScopeUserId, isOwnerAccessScope, parseAccessScope } from "@shared/kernel/access";
import { ensureUserEnvironment, resolveUserEnvironment } from "@shared/io/user-environment";
import { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";
import type { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import type { FileScheduledTaskStore } from "@modules/scheduling/infrastructure/file-scheduled-task-store";
import type { QuickJsWatchCheckRunner } from "@modules/scheduling/infrastructure/quickjs-watch-check-runner";
import {
  hasOwnedWatch,
  releaseWatchesOwnedByWorker,
} from "@modules/scheduling/application/watch-ownership";
import { AuthRequestService } from "@modules/auth-requests/application/auth-request-service";
import { formatAuthResolutionMessage } from "@modules/auth-requests/application/auth-request-worker-message";
import { createAuthRequestVerifier } from "@modules/auth-requests/application/auth-request-verifier";
import { FileAuthRequestStore } from "@modules/auth-requests/infrastructure/file-auth-request-store";
import { SecretService } from "@modules/secrets/application/secret-service";
import { formatSecretResolutionMessage } from "@modules/secrets/application/secret-worker-message";
import { FileSecretStore } from "@modules/secrets/infrastructure/file-secret-store";
import { SecretCipher, secretKeyPath } from "@modules/secrets/infrastructure/secret-cipher";
import { FileSecretRequestStore } from "@modules/secrets/infrastructure/file-secret-request-store";
import type { PiAgentFactory, PiModelRuntime } from "./bootstrap-model-runtime";
import type { PiStandaloneSessionRunner } from "@runtime/pi/pi-standalone-session-runner";
import type { BrowserDisplay } from "@runtime/browser/display";

export type WorkerCommandRunner = (
  command: string,
  options: ShellCommandOptions,
) => Promise<ShellCommandResult>;

export interface WorkerRuntimeDependencies {
  readonly agentDir: string;
  readonly stateDir: string;
  readonly skillsDirectories: readonly string[];
  readonly llm: AppConfig["llm"];
  readonly logger: Logger;
  readonly piAgentFactory: PiAgentFactory;
  readonly modelRuntime: PiModelRuntime;
  readonly sessionRunner: PiStandaloneSessionRunner;
  readonly taskCoordinator: TaskCoordinator;
  readonly maxWorkers?: number;
  readonly scheduledTaskStore: FileScheduledTaskStore;
  readonly watchCheckRunner: QuickJsWatchCheckRunner;
  readonly discordUserDirectory: DiscordUserDirectory;
  readonly ownerUserId: string | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly browserDisplay: BrowserDisplay | undefined;
  readonly workerResultTranslateConfig: AppConfig["llm"]["workerResultTranslate"];
  readonly getDiscordService: () => DiscordJsService;
  readonly onWorkerResult: (delivery: WorkerDelivery) => Promise<void>;
  readonly releaseWorkerSchedules: (worker: ClosedWorker) => Promise<void>;
}

export async function createWorkerRuntime(dependencies: WorkerRuntimeDependencies) {
  const {
    agentDir,
    stateDir,
    llm,
    logger,
    piAgentFactory,
    modelRuntime,
    sessionRunner,
    taskCoordinator,
    scheduledTaskStore,
    watchCheckRunner,
    discordUserDirectory,
    ownerUserId,
    environment,
    browserDisplay,
    workerResultTranslateConfig,
    getDiscordService,
    onWorkerResult,
    releaseWorkerSchedules,
  } = dependencies;

  const codingLlm = llm.worker ?? llm;
  const codingSessionRulesPath = await resolveCodingSessionRulesPath(
    dependencies.skillsDirectories,
  );
  const codingBackends = new CodingBackendRegistry([
    createPiCodingBackend({
      agentDir,
      logger,
      runner: sessionRunner,
      model: resolveConfiguredModel(codingLlm.provider, codingLlm.model, modelRuntime),
      ...(codingLlm.thinkingLevel ? { thinkingLevel: codingLlm.thinkingLevel } : {}),
      ...(codingSessionRulesPath ? { sessionRulesPath: codingSessionRulesPath } : {}),
    }),
  ]);
  const workerAgentCoordinatorRef = createLateRef<WorkerAgentCoordinator>("workerAgentCoordinator");
  // Why: verification runs after the request record is gone, so the worker's runner is remembered here.
  const workerCommandRunners = new Map<string, WorkerCommandRunner>();
  const secretCipher = new SecretCipher(secretKeyPath(agentDir));
  const siteLoginStore = new FileSiteLoginStore(agentDir, secretCipher);

  const secretService = new SecretService({
    secrets: new FileSecretStore(agentDir, secretCipher, logger),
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
      const sent = await workerAgentCoordinatorRef.get().send(
        {
          conversationKey: { kind: "discord", channelId: request.channelId },
          accessScope: scope,
        },
        request.workerId,
        formatSecretResolutionMessage(request, outcome, isSiteLoginSecretFields(request.fields)),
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
    verify: createAuthRequestVerifier({
      getWorkerCommandRunner: (workerId) => workerCommandRunners.get(workerId),
      logger,
    }),
    onResolved: async (request, resolution) => {
      const scope = parseAccessScope(request.accessScope);
      if (!scope) return;
      const sent = await workerAgentCoordinatorRef.get().send(
        {
          conversationKey: { kind: "discord", channelId: request.channelId },
          accessScope: scope,
        },
        request.workerId,
        formatAuthResolutionMessage(request, resolution),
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

  const workerAgentCoordinator = new WorkerAgentCoordinator({
    factory: piAgentFactory,
    systemPrompt: buildWorkerSystemPrompt({
      preferEnglishResult: workerResultTranslateConfig !== undefined,
    }),
    logger,
    store: new FileWorkerStore(resolve(stateDir, "workers")),
    taskCoordinator,
    ...(dependencies.maxWorkers !== undefined ? { maxWorkers: dependencies.maxWorkers } : {}),
    deleteWorkerSession: (workerId) =>
      deletePiSessionDirectory(agentDir, workerId, { kind: "worker", workerId }),
    hasOwnedWatches: async ({ id, conversationKey, accessScope }) => {
      const scope = parseAccessScope(accessScope);
      if (!scope) return false;
      return hasOwnedWatch(
        scheduledTaskStore,
        { channelId: conversationKey.channelId, accessScope: scope },
        id,
      );
    },
    createTools: (conversationKey, accessScope, workerId, toolContext) => {
      const discordService = getDiscordService();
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
          ? runHostCommand(workerShell.homeDirectory, command, options, environment)
          : runSandboxedCommand(
              workerEnvironment,
              command,
              workerSandboxCommandOptions(workerEnvironment, options),
              environment,
            );
      workerCommandRunners.set(workerId, runCommand);
      const siteLoginService = new SiteLoginService({
        logins: siteLoginStore,
        sha1Hasher: new NodeSha1Hasher(),
        browser: new CdpSiteLoginBrowser({
          environment: createAgentBrowserEnvironment({
            session: agentBrowserSessionName(workerUserId),
            profileDirectory: agentBrowserProfileDirectory(workerEnvironment),
            display: browserDisplay?.display,
          }),
          hostEnvironment: environment,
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
    onResult: (delivery) => onWorkerResult(delivery),
    onWorkerClosed: async ({ id, conversationKey, accessScope }) => {
      workerCommandRunners.delete(id);
      await releaseWorkerSchedules({ id, conversationKey, accessScope });
      const scope = parseAccessScope(accessScope);
      if (!scope) return;
      await releaseWatchesOwnedByWorker(
        scheduledTaskStore,
        { channelId: conversationKey.channelId, accessScope: scope },
        id,
      );
    },
  });
  workerAgentCoordinatorRef.set(workerAgentCoordinator);

  return { secretService, authRequestService, workerAgentCoordinator };
}

async function resolveCodingSessionRulesPath(
  skillsDirectories: readonly string[],
): Promise<string | undefined> {
  for (const directory of skillsDirectories) {
    const path = join(directory, "coding-task", "session-rules.md");
    const isFile = await stat(path).then(
      (stats) => stats.isFile(),
      () => false,
    );
    if (isFile) return path;
  }
  return undefined;
}
