import { randomUUID } from "node:crypto";

import type { Logger } from "pino";

import {
  PiSharedMemoryAgent,
  type PiMemoryRelevanceFilter,
  MarkdownSharedMemoryStore,
} from "@modules/shared-memory/composition";
import { PiUserMemoryAgent, MarkdownUserMemoryStore } from "@modules/user-memory/composition";
import { createPiMinimalAgentFactory } from "@runtime/pi/pi-minimal-agent-factory";
import { resolveConfiguredModel } from "@runtime/pi/pi-agent-runtime";
import type { PiStandaloneSessionRunner } from "@runtime/pi/pi-standalone-session-runner";
import { UserMemoryCoordinator, type UserMemoryConfig } from "@modules/user-memory";
import { SharedMemoryCoordinator, type SharedMemoryConfig } from "@modules/shared-memory";
import type { TaskCoordinator } from "@shared/kernel/task-coordinator";
import type { PiModelRuntime } from "./bootstrap-model-runtime";
import { pickDefined, whenEnabled } from "./feature-wiring";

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

  const userMemoryCoordinator = whenEnabled(userMemoryConfig, (config) => {
    if (!userMemoryStore || !userMemoryDirectory) return undefined;
    return new UserMemoryCoordinator({
      store: userMemoryStore,
      processor: new PiUserMemoryAgent({
        directory: userMemoryDirectory,
        factory: createPiMinimalAgentFactory({
          runner: sessionRunner,
          model: resolveConfiguredModel(config.llm.provider, config.llm.model, modelRuntime),
          cwd: userMemoryDirectory,
          ...(config.llm.thinkingLevel ? { thinkingLevel: config.llm.thinkingLevel } : {}),
        }),
      }),
      logger,
      taskCoordinator,
    });
  });

  const memorySessionId = `memory-${randomUUID()}`;
  const sharedMemoryCoordinator = whenEnabled(sharedMemoryConfig, (config) => {
    const relevance =
      relevanceConfiguration && relevanceFilter
        ? {
            filter: relevanceFilter,
            maxCandidates: relevanceConfiguration.maxCandidates,
            mode: relevanceConfiguration.mode,
          }
        : undefined;
    return new SharedMemoryCoordinator({
      store: new MarkdownSharedMemoryStore(config.directory),
      idleSeconds: config.idleSeconds,
      logger,
      maxBatchAgeSeconds: config.maxBatchAgeSeconds,
      maxBatchMessages: config.maxBatchMessages,
      processor: new PiSharedMemoryAgent({
        directory: config.directory,
        sessionId: memorySessionId,
        createFactory: (directory) =>
          createPiMinimalAgentFactory({
            runner: sessionRunner,
            model: resolveConfiguredModel(config.llm.provider, config.llm.model, modelRuntime),
            cwd: directory,
            ...(config.llm.thinkingLevel ? { thinkingLevel: config.llm.thinkingLevel } : {}),
          }),
      }),
      taskCoordinator,
      ...pickDefined({ relevance }),
    });
  });

  return { sharedMemoryCoordinator, userMemoryCoordinator };
}
