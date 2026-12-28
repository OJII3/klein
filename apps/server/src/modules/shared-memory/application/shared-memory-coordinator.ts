import type { Logger } from "pino";

import type { DiscordMessage } from "@shared/model/discord/message";
import { formatDiscordMessage } from "@modules/discord";
import { IdleBatchQueue } from "@shared/kernel/idle-batch-queue";
import type { TaskCoordinator } from "@shared/kernel/task-coordinator";
import { renderSharedMemoryContextForInjection } from "./shared-memory-context-renderer";
import {
  hasNgramTerms,
  rankSharedMemoryFacts,
  selectSharedMemoryFacts,
  sharedMemoryFactKey,
  type ScoredSharedMemoryFact,
} from "../domain/shared-memory-relevance";
import {
  sharedMemoryScopeKey,
  type SharedMemoryLocation,
  type SharedMemoryMessage,
  type SharedMemoryScope,
  type SharedMemoryScopeState,
  type SharedMemorySummary,
} from "../domain/shared-memory";
import type {
  MemoryRelevanceFilter,
  MemoryRelevanceImage,
  MemoryRelevanceMessage,
  MemoryRelevanceVerdict,
} from "../ports/memory-relevance-filter";
import type { SharedMemoryProcessor } from "../ports/shared-memory-processor";
import type { SharedMemoryConversation } from "../ports/shared-memory-conversation";
import type { SharedMemoryReader, SharedMemoryStore } from "../ports/shared-memory-store";

export interface SharedMemoryCoordinatorOptions {
  readonly store: SharedMemoryStore;
  readonly idleSeconds: number;
  readonly maxBatchAgeSeconds: number;
  readonly maxBatchMessages: number;
  readonly logger: Logger;
  readonly processor: SharedMemoryProcessor;
  readonly taskCoordinator: TaskCoordinator;
  readonly relevance?: {
    readonly filter: MemoryRelevanceFilter;
    readonly mode: "shadow" | "on";
    readonly maxCandidates: number;
  };
}

const RELEVANCE_FAILURE_FACT_LIMIT = 10;

interface RelevanceLogFact {
  readonly scopeKey: string;
  readonly score: number;
  readonly probability: number | null;
  readonly outcome: "kept" | "dropped";
  readonly reason: "limit" | "classifier";
  readonly preview: string;
}

export class SharedMemoryCoordinator implements SharedMemoryReader, SharedMemoryConversation {
  private readonly logger: Logger;
  private readonly queue: IdleBatchQueue<string, DiscordMessage>;
  private readonly guildOperations = new Map<string, Promise<void>>();
  private disposed = false;

  constructor(private readonly options: SharedMemoryCoordinatorOptions) {
    this.logger = options.logger.child({ component: "memory-coordinator" });
    this.queue = new IdleBatchQueue({
      idleSeconds: options.idleSeconds,
      maxBatchAgeSeconds: options.maxBatchAgeSeconds,
      maxBatchMessages: options.maxBatchMessages,
      keyOf: (message) => message.guildId,
      onError: ({ key: guildId, batch, error, durationMs }) => {
        this.logger.warn(
          {
            durationMs,
            err: error,
            event: "shared_memory_processing_failed",
            guildId,
            messageCount: batch.length,
          },
          "Failed to process shared memory",
        );
      },
      run: (guildId, messages) => this.processGuild(guildId, messages),
      taskCoordinator: options.taskCoordinator,
    });
  }

  enqueue(message: DiscordMessage): void {
    // Why: A turn that finishes during shutdown can still call enqueue; shutdown waits for turns before dispose, and anything arriving after dispose is dropped instead of throwing from a finally block.
    if (this.disposed) return;
    this.queue.enqueue(message);
  }

  async getContext(
    location: SharedMemoryLocation,
    request?: {
      readonly query?: string;
      readonly recentConversation?: readonly MemoryRelevanceMessage[];
      readonly images?: readonly MemoryRelevanceImage[];
    },
  ): Promise<string | undefined> {
    // Why: A read after dispose degrades to no memory context rather than rejecting and failing the caller; writes reject because they cannot be persisted.
    if (this.disposed) return undefined;

    try {
      const scopes: SharedMemoryScope[] = [
        { type: "guild" },
        { channelId: location.channelId, type: "channel" },
        ...(location.threadId
          ? [
              {
                channelId: location.channelId,
                threadId: location.threadId,
                type: "thread" as const,
              },
            ]
          : []),
      ];
      const states = await Promise.all(
        scopes.map(async (scope) => ({
          memory: await this.options.store.read(location.guildId, scope),
          scope,
        })),
      );
      const query = request?.query;
      const relevance = this.options.relevance;
      if (
        relevance === undefined ||
        query === undefined ||
        query.length === 0 ||
        !hasNgramTerms(query)
      ) {
        return renderSharedMemoryContextForInjection(states);
      }
      return await this.renderRelevantContext(
        location,
        states,
        {
          query,
          ...(request?.recentConversation
            ? { recentConversation: request.recentConversation }
            : {}),
          ...(request?.images ? { images: request.images } : {}),
        },
        relevance,
      );
    } catch (error) {
      this.logger.warn(
        { err: error, event: "shared_memory_context_read_failed", guildId: location.guildId },
        "Failed to read shared memory context",
      );
      return undefined;
    }
  }

  async listGuilds(): Promise<readonly SharedMemorySummary[]> {
    if (this.disposed) return [];

    const guildIds = await this.options.store.listGuildIds();
    const summaries = await Promise.all(
      guildIds.map(async (guildId): Promise<SharedMemorySummary | undefined> => {
        const files = await this.options.store.listFiles(guildId);
        if (files.length === 0) return undefined;
        return {
          guildId,
          itemCount: files.reduce(
            (total, file) => total + file.facts.length + file.preferences.length,
            0,
          ),
          updatedAt: files.reduce<string | null>(
            (latest, file) =>
              latest === null || file.updatedAt > latest ? file.updatedAt : latest,
            null,
          ),
        };
      }),
    );

    return summaries.filter((summary): summary is SharedMemorySummary => summary !== undefined);
  }

  async readGuild(guildId: string) {
    if (this.disposed) return { files: [], guildId };
    return { files: await this.options.store.listFiles(guildId), guildId };
  }

  writeFile(guildId: string, scope: SharedMemoryScope, content: string): Promise<void> {
    if (this.disposed) return Promise.reject(new Error("Memory coordinator is disposed"));
    return this.runGuildOperation(guildId, () =>
      this.options.store.writeContent(guildId, scope, content),
    );
  }

  deleteFile(guildId: string, scope: SharedMemoryScope): Promise<void> {
    if (this.disposed) return Promise.reject(new Error("Memory coordinator is disposed"));
    return this.runGuildOperation(guildId, () => this.options.store.delete(guildId, scope));
  }

  dispose(): void {
    this.disposed = true;
    this.queue.dispose();
  }

  async flush(): Promise<void> {
    if (this.disposed) return;
    await this.queue.flush();
  }

  private async renderRelevantContext(
    location: SharedMemoryLocation,
    states: readonly SharedMemoryScopeState[],
    request: {
      readonly query: string;
      readonly recentConversation?: readonly MemoryRelevanceMessage[];
      readonly images?: readonly MemoryRelevanceImage[];
    },
    relevance: NonNullable<SharedMemoryCoordinatorOptions["relevance"]>,
  ): Promise<string | undefined> {
    const startedAt = Date.now();
    const rankingQuery = [
      request.query,
      ...(request.recentConversation ?? []).map((message) => message.text),
    ]
      .filter((part) => part.length > 0)
      .join("\n");
    const ranked = rankSharedMemoryFacts(rankingQuery, states);
    if (ranked.length === 0) return renderSharedMemoryContextForInjection(states);

    const candidates = ranked
      .filter((fact) => fact.score > 0)
      .slice(0, relevance.maxCandidates)
      .map((fact, index) => ({ fact, id: `fact-${index}` }));
    const candidateByKey = new Map(
      candidates.map(({ fact, id }) => [factKey(fact), { fact, id }] as const),
    );

    let error: string | undefined;
    let verdicts: readonly MemoryRelevanceVerdict[] = [];
    if (candidates.length > 0) {
      try {
        const result = await relevance.filter.filter({
          candidates: candidates.map(({ fact, id }) => ({ id, text: fact.text })),
          query: request.query,
          ...(request.recentConversation ? { recentConversation: request.recentConversation } : {}),
          ...(request.images ? { images: request.images } : {}),
        });
        verdicts = result.verdicts;
        if (verdicts.length === 0) error = result.error ?? "no verdict";
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
    }

    if (error !== undefined) {
      const fallbackSelected = new Set(
        ranked.slice(0, RELEVANCE_FAILURE_FACT_LIMIT).map((fact) => factKey(fact)),
      );
      const keptCount = fallbackSelected.size;
      this.logger.info(
        {
          droppedCount: ranked.length - keptCount,
          durationMs: Date.now() - startedAt,
          error,
          event: "shared_memory_relevance_decided",
          failed: true,
          facts: [],
          guildId: location.guildId,
          keptCount,
          mode: relevance.mode,
          noMatchCount: 0,
        },
        "Decided shared memory relevance",
      );
      return renderSharedMemoryContextForInjection(
        selectSharedMemoryFacts(states, fallbackSelected),
      );
    }

    const verdictById = new Map(verdicts.map((verdict) => [verdict.id, verdict] as const));
    const projectedSelected = new Set<string>();
    const loggedFacts: RelevanceLogFact[] = [];
    let keptCount = 0;
    let noMatchCount = 0;

    for (const fact of ranked) {
      if (fact.score === 0) {
        noMatchCount += 1;
        continue;
      }

      const key = factKey(fact);
      const candidate = candidateByKey.get(key);
      let outcome: RelevanceLogFact["outcome"] = "dropped";
      let reason: RelevanceLogFact["reason"] = "limit";
      let probability: number | null = null;

      if (candidate !== undefined) {
        reason = "classifier";
        const verdict = verdictById.get(candidate.id);
        const keep = verdict === undefined || verdict.keep;
        probability = verdict?.probability ?? null;
        if (keep) {
          outcome = "kept";
          projectedSelected.add(key);
        }
      }

      if (outcome === "kept") keptCount += 1;
      loggedFacts.push({
        outcome,
        preview: Array.from(fact.text).slice(0, 80).join(""),
        probability,
        reason,
        scopeKey: sharedMemoryScopeKey(fact.scope),
        score: Math.round(fact.score * 100) / 100,
      });
    }

    this.logger.info(
      {
        droppedCount: ranked.length - keptCount,
        durationMs: Date.now() - startedAt,
        event: "shared_memory_relevance_decided",
        failed: false,
        facts: loggedFacts,
        guildId: location.guildId,
        keptCount,
        mode: relevance.mode,
        noMatchCount,
      },
      "Decided shared memory relevance",
    );

    if (relevance.mode === "shadow") return renderSharedMemoryContextForInjection(states);
    return renderSharedMemoryContextForInjection(
      selectSharedMemoryFacts(states, projectedSelected),
    );
  }

  private processGuild(guildId: string, messages: readonly DiscordMessage[]): Promise<void> {
    const startedAt = Date.now();
    return this.runGuildOperation(guildId, async () => {
      const states = await this.readScopeStates(guildId, messages);
      await this.options.processor.process(
        guildId,
        states,
        messages.map((message) => toSharedMemoryMessage(message)),
      );

      this.logger.info(
        {
          durationMs: Date.now() - startedAt,
          event: "shared_memory_processed",
          guildId,
          messageCount: messages.length,
          scopeCount: states.length,
        },
        "Processed shared memory",
      );
    });
  }

  private async readScopeStates(
    guildId: string,
    messages: readonly DiscordMessage[],
  ): Promise<SharedMemoryScopeState[]> {
    const scopes = new Map<string, SharedMemoryScope>();
    const guildScope: SharedMemoryScope = { type: "guild" };
    scopes.set(sharedMemoryScopeKey(guildScope), guildScope);

    for (const message of messages) {
      const channelId = message.parentChannelId ?? message.channelId;
      const channelScope: SharedMemoryScope = { channelId, type: "channel" };
      scopes.set(sharedMemoryScopeKey(channelScope), channelScope);

      if (message.threadId) {
        const threadScope: SharedMemoryScope = {
          channelId,
          threadId: message.threadId,
          type: "thread",
        };
        scopes.set(sharedMemoryScopeKey(threadScope), threadScope);
      }
    }

    return Promise.all(
      [...scopes.values()].map(async (scope) => ({
        memory: await this.options.store.read(guildId, scope),
        scope,
      })),
    );
  }

  private runGuildOperation(guildId: string, operation: () => Promise<void>): Promise<void> {
    const previous = this.guildOperations.get(guildId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    const tracked = current.then(
      () => undefined,
      () => undefined,
    );
    this.guildOperations.set(guildId, tracked);
    void tracked.finally(() => {
      if (this.guildOperations.get(guildId) === tracked) {
        this.guildOperations.delete(guildId);
      }
    });
    return current;
  }
}

function factKey(fact: ScoredSharedMemoryFact): string {
  return sharedMemoryFactKey(fact.scope, fact.factIndex);
}

function toSharedMemoryMessage(message: DiscordMessage): SharedMemoryMessage {
  return {
    channelId: message.channelId,
    content: formatDiscordMessage(message),
    id: message.id,
    ...(message.parentChannelId ? { parentChannelId: message.parentChannelId } : {}),
    ...(message.threadId ? { threadId: message.threadId } : {}),
  };
}
