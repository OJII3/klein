import { randomUUID } from "node:crypto";

import type { Logger } from "pino";

import { PiSharedMemoryAgent } from "@modules/shared-memory/infrastructure/pi/pi-shared-memory-agent";
import { PiUserMemoryAgent } from "@modules/user-memory/infrastructure/pi/pi-user-memory-agent";
import { createPiMinimalAgentFactory } from "@runtime/pi/pi-minimal-agent-factory";
import { resolveConfiguredModel } from "@runtime/pi/pi-agent-runtime";
import type { PiStandaloneSessionRunner } from "@runtime/pi/pi-standalone-session-runner";
import type { PiMemoryRelevanceFilter } from "@modules/shared-memory/infrastructure/pi/pi-memory-relevance-filter";
import { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import { UserMemoryCoordinator } from "@modules/user-memory/application/user-memory-coordinator";
import type { UserMemoryConfig } from "@modules/user-memory/application/user-memory-config";
import { SharedMemoryCoordinator } from "@modules/shared-memory/application/shared-memory-coordinator";
import type { SharedMemoryConfig } from "@modules/shared-memory/application/shared-memory-config";
import { MarkdownSharedMemoryStore } from "@modules/shared-memory/infrastructure/markdown-shared-memory-store";
import type { TaskCoordinator } from "@shared/contracts/task-coordinator";
import type { PiModelRuntime } from "./bootstrap-model-runtime";

export interface MemoryRuntimeDependencies {
  readonly sharedMemoryConfig: SharedMemoryConfig;
  readonly userMemoryConfig: UserMemoryConfig | undefined;
  readonly userMemoryStore: MarkdownUserMemoryStore | undefined;
  readonly userMemoryDirectory: string | undefined;
  readonly sessionRunner: PiStandaloneSessionRunner;
  readonly modelRuntime: PiModelRuntime;
  readonly taskCoordinator: TaskCoordinator;
  readonly logger: Logger;
  readonly relevanceConfiguration: SharedMemoryConfig["relevance"];
  readonly relevanceFilter: PiMemoryRelevanceFilter | undefined;
}

export function createMemoryRuntime(dependencies: MemoryRuntimeDependencies) {
  const {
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
  } = dependencies;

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

  const memorySessionId = `memory-${randomUUID()}`;
  const sharedMemoryCoordinator = sharedMemoryConfig.enabled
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

  return { sharedMemoryCoordinator, userMemoryCoordinator };
}
