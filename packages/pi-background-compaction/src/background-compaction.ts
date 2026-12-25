import {
  buildSessionProjection,
  compact,
  DEFAULT_COMPACTION_SETTINGS,
  findCutPoint,
  getLatestCompactionEntry,
  sessionEntryToContextMessages,
  type CompactionResult,
  type CompactionSettings,
  type ExtensionContext,
  type ExtensionFactory,
  type FileOperations,
  type SessionBeforeCompactEvent,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { Api, Model, ProviderHeaders, RetryPolicy } from "@earendil-works/pi-ai";

export const BACKGROUND_COMPACTION_LEAD_TOKENS = 32_768;

export type BackgroundCompactionPreparation = SessionBeforeCompactEvent["preparation"];

type ResolvedCompactionSettings = BackgroundCompactionPreparation["settings"];
type UnknownApiModel = Omit<Model<Api>, "api" | "compat"> & { readonly api: unknown };

export type BackgroundCompactionSummarizer = (
  preparation: BackgroundCompactionPreparation,
  context: ExtensionContext,
  signal: AbortSignal,
) => Promise<CompactionResult | undefined>;

export interface BackgroundCompactionHandoff {
  readonly instructions: string;
  readonly summarize: BackgroundCompactionSummarizer;
}

export interface BackgroundCompactionLogger {
  child(bindings: Record<string, unknown>): BackgroundCompactionLogger;
  error(meta: Record<string, unknown>, message: string): void;
}

export interface BackgroundCompactionSettings {
  getCompactionSettings(): CompactionSettings;
  getRetrySettings(): RetryPolicy;
}

export interface BackgroundCompactionOptions {
  readonly settings: BackgroundCompactionSettings;
  readonly handoff?: BackgroundCompactionHandoff;
  readonly leadTokens?: number;
  readonly logger?: BackgroundCompactionLogger;
  readonly summarize?: BackgroundCompactionSummarizer;
}

interface PendingCompaction {
  readonly controller: AbortController;
  readonly firstKeptEntryId: string;
  readonly summarizedEntryIds: readonly string[];
  readonly summarizedEdits: ReadonlyMap<string, string>;
  result?: CompactionResult;
}

interface CompactionState {
  pending?: PendingCompaction;
}

/**
 * Why: Prepare Pi's normal compaction summary while the session is otherwise idle.
 * The actual session mutation is still performed by AgentSession through the
 * session_before_compact hook, keeping Pi's history and lifecycle events intact.
 */
export function createBackgroundCompactionExtension(
  options: BackgroundCompactionOptions,
): ExtensionFactory {
  const leadTokens = options.leadTokens ?? BACKGROUND_COMPACTION_LEAD_TOKENS;
  const logger = options.logger?.child({ component: "pi-background-compaction" });
  const summarize =
    options.summarize ??
    ((preparation, context, signal) =>
      summarizeWithPi(preparation, context, signal, options.settings));
  const handoff = options.handoff;

  return (pi) => {
    /*
     * Why: Scope pending work to each extension instance so reloads and
     * re-instantiation never share or cancel another instance's summary.
     */
    const state: CompactionState = {};

    pi.on("turn_end", (_event, context) => {
      const branchEntries = context.sessionManager.getBranch();
      const editBaseline = state.pending;
      if (
        editBaseline &&
        !editMapsEqual(
          latestContextEditIds(branchEntries, editBaseline.summarizedEntryIds),
          editBaseline.summarizedEdits,
        )
      ) {
        cancelPending(state, editBaseline);
      }
      const compactionSettings = resolveCompactionSettings(
        options.settings.getCompactionSettings(),
      );
      const contextUsage = context.getContextUsage();
      if (
        !compactionSettings.enabled ||
        !contextUsage ||
        contextUsage.tokens === null ||
        !shouldStartBackgroundCompaction(
          contextUsage.tokens,
          contextUsage.contextWindow,
          compactionSettings.reserveTokens,
          leadTokens,
        )
      ) {
        return;
      }

      const preparation = prepareBackgroundCompaction(
        branchEntries,
        compactionSettings,
        contextUsage.tokens,
      );
      if (!preparation) return;

      const pending = state.pending;
      if (pending && isCompatible(pending, preparation, branchEntries)) return;
      if (pending) cancelPending(state, pending);

      const controller = new AbortController();
      const summarizedEntryIds = entryIdsBefore(branchEntries, preparation.firstKeptEntryId);
      const nextPending: PendingCompaction = {
        controller,
        firstKeptEntryId: preparation.firstKeptEntryId,
        summarizedEntryIds,
        summarizedEdits: latestContextEditIds(branchEntries, summarizedEntryIds),
      };
      state.pending = nextPending;

      void (async () => {
        try {
          const result = await summarize(preparation, context, controller.signal);
          if (state.pending !== nextPending) return;
          if (
            !result ||
            result.firstKeptEntryId !== nextPending.firstKeptEntryId ||
            controller.signal.aborted
          ) {
            state.pending = undefined;
            return;
          }
          nextPending.result = result;
        } catch (error: unknown) {
          if (state.pending !== nextPending) return;
          state.pending = undefined;
          if (!controller.signal.aborted) {
            logger?.error(
              { err: error, event: "pi_background_compaction_failed" },
              "Pi background compaction failed",
            );
          }
        }
      })();
    });

    pi.on("session_before_compact", (event, context) => {
      const pending = state.pending;

      if (handoff !== undefined && event.customInstructions === handoff.instructions) {
        if (pending) cancelPending(state, pending);
        return handoff
          .summarize(event.preparation, context, event.signal)
          .then((compaction) => (compaction ? { compaction } : { cancel: true }))
          .catch((error: unknown) => {
            logger?.error(
              { err: error, event: "pi_handoff_compaction_failed" },
              "Failed to summarize the handoff context",
            );
            return { cancel: true };
          });
      }

      if (!pending) return undefined;

      if (
        event.customInstructions !== undefined ||
        !pending.result ||
        !isCompatible(pending, event.preparation, event.branchEntries)
      ) {
        cancelPending(state, pending);
        return undefined;
      }

      state.pending = undefined;
      return {
        compaction: {
          ...pending.result,
          firstKeptEntryId: event.preparation.firstKeptEntryId,
          tokensBefore: event.preparation.tokensBefore,
        },
      };
    });

    pi.on("session_shutdown", () => {
      if (state.pending) cancelPending(state, state.pending);
    });
  };
}

export function shouldStartBackgroundCompaction(
  contextTokens: number,
  contextWindow: number,
  reserveTokens: number,
  leadTokens: number = BACKGROUND_COMPACTION_LEAD_TOKENS,
): boolean {
  const startAt = Math.max(0, contextWindow - reserveTokens - leadTokens);
  return contextTokens >= startAt;
}

function isCompatible(
  pending: PendingCompaction,
  preparation: BackgroundCompactionPreparation,
  branchEntries: readonly SessionEntry[],
): boolean {
  if (pending.firstKeptEntryId !== preparation.firstKeptEntryId) return false;

  const firstKeptIndex = branchEntries.findIndex(
    (entry) => entry.id === preparation.firstKeptEntryId,
  );
  if (firstKeptIndex < 0) return false;

  const currentSummarizedIds = branchEntries.slice(0, firstKeptIndex).map((entry) => entry.id);
  if (currentSummarizedIds.length !== pending.summarizedEntryIds.length) return false;
  if (!currentSummarizedIds.every((id, index) => id === pending.summarizedEntryIds[index])) {
    return false;
  }
  return editMapsEqual(
    latestContextEditIds(branchEntries, pending.summarizedEntryIds),
    pending.summarizedEdits,
  );
}

function latestContextEditIds(
  branchEntries: readonly SessionEntry[],
  summarizedEntryIds: readonly string[],
): ReadonlyMap<string, string> {
  const targets = new Set(summarizedEntryIds);
  const latest = new Map<string, string>();
  for (const entry of branchEntries) {
    if (entry.type === "context_edit" && targets.has(entry.targetId)) {
      latest.set(entry.targetId, entry.id);
    }
  }
  return latest;
}

function editMapsEqual(
  left: ReadonlyMap<string, string>,
  right: ReadonlyMap<string, string>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [targetId, editId] of left) {
    if (right.get(targetId) !== editId) return false;
  }
  return true;
}

function entryIdsBefore(
  branchEntries: readonly { id: string }[],
  firstKeptEntryId: string,
): readonly string[] {
  const firstKeptIndex = branchEntries.findIndex((entry) => entry.id === firstKeptEntryId);
  return firstKeptIndex < 0 ? [] : branchEntries.slice(0, firstKeptIndex).map((entry) => entry.id);
}

function cancelPending(state: CompactionState, pending: PendingCompaction): void {
  if (state.pending !== pending) return;
  pending.controller.abort();
  state.pending = undefined;
}

async function summarizeWithPi(
  preparation: BackgroundCompactionPreparation,
  context: ExtensionContext,
  signal: AbortSignal,
  settings: BackgroundCompactionSettings,
): Promise<CompactionResult | undefined> {
  const model = context.model ? toApiModel(context.model) : undefined;
  if (!model) return undefined;

  const auth = await context.modelRegistry.getApiKeyAndHeaders(model);
  if (!auth.ok) {
    throw new Error(auth.error);
  }

  const requestModel = auth.baseUrl ? { ...model, baseUrl: auth.baseUrl } : model;
  return compact(
    preparation,
    requestModel,
    auth.apiKey,
    toRequestHeaders(auth.headers),
    undefined,
    signal,
    context.thinkingLevel,
    undefined,
    auth.env,
    settings.getRetrySettings(),
    undefined,
    context.sessionManager.getSessionId(),
  );
}

function toApiModel(model: UnknownApiModel): Model<Api> | undefined {
  if (typeof model.api !== "string") return undefined;
  return { ...model, api: model.api };
}

function prepareBackgroundCompaction(
  branchEntries: SessionEntry[],
  settings: ResolvedCompactionSettings,
  contextTokens: number,
): BackgroundCompactionPreparation | undefined {
  if (branchEntries.at(-1)?.type === "compaction") return undefined;

  const previousCompaction = getLatestCompactionEntry(branchEntries);
  const previousCompactionIndex = previousCompaction
    ? branchEntries.findIndex((entry) => entry.id === previousCompaction.id)
    : -1;
  const previousCompactionBoundary = previousCompaction
    ? branchEntries.findIndex((entry) => entry.id === previousCompaction.firstKeptEntryId)
    : -1;
  const boundaryStart = previousCompaction
    ? previousCompactionBoundary >= 0
      ? previousCompactionBoundary
      : previousCompactionIndex + 1
    : 0;
  const cutPoint = findCutPoint(
    branchEntries,
    boundaryStart,
    branchEntries.length,
    settings.keepRecentTokens,
  );
  const firstKeptEntry = branchEntries[cutPoint.firstKeptEntryIndex];
  if (!firstKeptEntry || cutPoint.isSplitTurn) return undefined;

  const projectedMessagesByEntryId = new Map(
    buildSessionProjection(branchEntries).entries.map((entry) => [
      entry.sourceEntry.id,
      entry.messages,
    ]),
  );
  const messagesToSummarize = branchEntries
    .slice(boundaryStart, cutPoint.firstKeptEntryIndex)
    .flatMap(
      (entry) => projectedMessagesByEntryId.get(entry.id) ?? sessionEntryToContextMessages(entry),
    );
  if (messagesToSummarize.length === 0) return undefined;

  return {
    firstKeptEntryId: firstKeptEntry.id,
    messagesToSummarize,
    turnPrefixMessages: [],
    isSplitTurn: false,
    tokensBefore: contextTokens,
    previousSummary: previousCompaction?.summary,
    fileOps: emptyFileOperations(),
    settings,
  };
}

function resolveCompactionSettings(settings: CompactionSettings): ResolvedCompactionSettings {
  return {
    enabled: settings.enabled ?? DEFAULT_COMPACTION_SETTINGS.enabled,
    reserveTokens: settings.reserveTokens ?? DEFAULT_COMPACTION_SETTINGS.reserveTokens,
    keepRecentTokens: settings.keepRecentTokens ?? DEFAULT_COMPACTION_SETTINGS.keepRecentTokens,
  };
}

function emptyFileOperations(): FileOperations {
  return {
    read: new Set(),
    written: new Set(),
    edited: new Set(),
  };
}

function toRequestHeaders(
  headers: ProviderHeaders | undefined,
): Record<string, string> | undefined {
  if (!headers) return undefined;

  return Object.fromEntries(
    Object.entries(headers).filter((entry): entry is [string, string] => entry[1] !== null),
  );
}
