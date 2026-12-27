import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { Logger } from "pino";

import {
  buildWorkerSystemPrompt,
  WorkerAgentCoordinator,
} from "@application/worker/worker-agent-coordinator";
import { FileWorkerStore } from "@application/worker/worker-store";
import {
  createDeferredValue,
  type DiscordToolPort,
  type WorkerOutcomePort,
} from "./application-ports";
import { createWorkerTools } from "@agents/discord/tools/worker";
import { createAuthRequestTools } from "@agents/tools/auth-requests";
import { createSecretTools } from "@agents/tools/secrets";
import { createSiteLoginTools } from "@agents/tools/site-login";
import { createAgentBrowserEnvironment } from "@klein/pi-agent-browser-mcp";
import {
  createPiCodingBackend,
  resolveCodingProjectRoots,
} from "@modules/coding/infrastructure/pi/pi-coding-backend";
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
  createWorkerShellBashExtension,
  hostHomeDirectory,
  resolveWorkerShell,
  workerSandboxCommandOptions,
} from "@runtime/pi/worker-shell";
import { resolveConfiguredModel } from "@runtime/pi/pi-agent-runtime";
import { deletePiSessionDirectory } from "@runtime/pi/pi-session-manager";
import type { AppConfig } from "./config/config-schema";
import type { TaskCoordinator } from "@shared/kernel/task-coordinator";
import {
  isOwnerAccessScope,
  parseAccessScope,
  resolveConversationPrincipal,
  resolveAccessScopeUserId,
  type AccessScope,
} from "@shared/kernel/access";
import { ensureUserEnvironment, resolveUserEnvironment } from "@shared/io/user-environment";
import type { DiscordUserResolver } from "@modules/discord/ports/discord-user-resolver";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import type { WatchCheckRunner } from "@modules/scheduling/ports/watch-check-runner";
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
  readonly scheduledTaskStore: ScheduledTaskStore;
  readonly watchCheckRunner: WatchCheckRunner;
  readonly discordUserDirectory: DiscordUserResolver;
  readonly ownerUserId: string | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly browserDisplay: BrowserDisplay | undefined;
  readonly workerResultTranslateConfig: AppConfig["llm"]["workerResultTranslate"];
  readonly discordService: DiscordToolPort;
  readonly outcomes: WorkerOutcomePort;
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
    discordService,
    outcomes,
  } = dependencies;

  const codingLlm = llm.worker ?? llm;
  const codingSessionRulesPath = await resolveCodingSessionRulesPath(
    dependencies.skillsDirectories,
  );
  const codingSandboxBase = ensureUserEnvironment(
    resolveUserEnvironment(agentDir, ownerUserId ?? "coding"),
  );
  const codingBackends = new CodingBackendRegistry([
    createPiCodingBackend({
      agentDir,
      logger,
      runner: sessionRunner,
      model: resolveConfiguredModel(codingLlm.provider, codingLlm.model, modelRuntime),
      allowedProjectRoots: await resolveCodingProjectRoots({ environment }),
      createBashExtension: (project) =>
        createWorkerShellBashExtension(
          {
            kind: "sandbox",
            environment: { ...codingSandboxBase, workspaceDirectory: project },
          },
          { hostEnvironment: environment },
        ),
      ...(codingLlm.thinkingLevel ? { thinkingLevel: codingLlm.thinkingLevel } : {}),
      ...(codingSessionRulesPath ? { sessionRulesPath: codingSessionRulesPath } : {}),
    }),
  ]);
  const workerAgentCoordinatorReady = createDeferredValue<WorkerAgentCoordinator>();
  // Why: verification runs after the request record is gone, so the worker's runner is remembered here.
  const workerCommandRunners = new Map<string, WorkerCommandRunner>();
  const secretCipher = new SecretCipher(secretKeyPath(agentDir));
  const siteLoginStore = new FileSiteLoginStore(agentDir, secretCipher);

  const createWorkerExecution = (
    workerId: string,
    accessScope: AccessScope,
    ownerFeaturesAllowed: boolean,
  ) => {
    const workerUserId = resolveAccessScopeUserId(accessScope, ownerFeaturesAllowed);
    if (!workerUserId) return undefined;
    const workerEnvironment = ensureUserEnvironment(resolveUserEnvironment(agentDir, workerUserId));
    const workerShell = resolveWorkerShell({
      role: { kind: "worker", workerId },
      ownerFeaturesAllowed,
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
    return { workerUserId, workerEnvironment, runCommand };
  };
  // Why: a worker restored after a restart has no runtime yet, so its scope comes from the coordinator and its runner is rebuilt on demand.
  const getWorkerCommandRunner = (workerId: string): WorkerCommandRunner | undefined => {
    const cached = workerCommandRunners.get(workerId);
    if (cached) return cached;
    const scope = workerAgentCoordinatorReady.peek()?.scopeOf(workerId);
    if (!scope) return undefined;
    const execution = createWorkerExecution(
      workerId,
      scope.accessScope,
      scope.ownerFeaturesAllowed,
    );
    if (!execution) return undefined;
    workerCommandRunners.set(workerId, execution.runCommand);
    return execution.runCommand;
  };

  const secretService = new SecretService({
    secrets: new FileSecretStore(agentDir, secretCipher, logger),
    requests: new FileSecretRequestStore(resolve(stateDir, "secret-requests.json")),
    siteLogin: {
      claims: (fields) => isSiteLoginSecretFields(fields),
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
      const workers = await workerAgentCoordinatorReady.promise;
      const scope = workers.scopeOf(request.workerId);
      const sent =
        scope !== undefined &&
        scope.accessScope === request.accessScope &&
        scope.conversationKey.channelId === request.channelId
          ? await workers.send(
              scope,
              request.workerId,
              formatSecretResolutionMessage(
                request,
                outcome,
                isSiteLoginSecretFields(request.fields),
              ),
            )
          : false;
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
      getWorkerCommandRunner,
      logger,
    }),
    onResolved: async (request, resolution) => {
      const workers = await workerAgentCoordinatorReady.promise;
      const scope = workers.scopeOf(request.workerId);
      const sent =
        scope !== undefined &&
        scope.accessScope === request.accessScope &&
        scope.conversationKey.channelId === request.channelId
          ? await workers.send(
              scope,
              request.workerId,
              formatAuthResolutionMessage(request, resolution),
            )
          : false;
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
    createTools: (conversationKey, accessScope, ownerFeaturesAllowed, workerId, toolContext) => {
      const principal = resolveConversationPrincipal({
        accessScope,
        ownerUserId,
        ownerFeaturesAllowed,
      });
      const ownerRequester =
        principal.ownerUserId !== undefined &&
        isOwnerAccessScope(accessScope, principal.ownerUserId)
          ? { userId: principal.ownerUserId }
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
        ownerFeaturesAllowed,
      );
      const execution = createWorkerExecution(workerId, accessScope, ownerFeaturesAllowed);
      if (!execution) return workerTools;
      const { workerUserId, workerEnvironment, runCommand } = execution;
      // Why: login and verification must see the same environment (owner workers run on the host, others in the sandbox); the user sees the exact command in the DM and approves it before it runs.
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
    onResult: (delivery) =>
      outcomes.deliverWorkerResult(delivery.conversationKey, delivery.accessScope, delivery.result),
    onWorkerClosed: async ({ id, conversationKey, accessScope, ownerFeaturesAllowed }) => {
      workerCommandRunners.delete(id);
      await outcomes.releaseWorkerSchedules({
        id,
        conversationKey,
        accessScope,
        ownerFeaturesAllowed,
      });
      const scope = parseAccessScope(accessScope);
      if (!scope) return;
      await releaseWatchesOwnedByWorker(
        scheduledTaskStore,
        { channelId: conversationKey.channelId, accessScope: scope },
        id,
      );
    },
  });
  workerAgentCoordinatorReady.resolve(workerAgentCoordinator);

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
