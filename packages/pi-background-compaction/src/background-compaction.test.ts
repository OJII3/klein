import assert from "node:assert/strict";
import test from "node:test";

import {
  SessionManager,
  SettingsManager,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";

import { type BackgroundCompactionPreparation, createBackgroundCompactionExtension } from "./index";
import {
  createStubAssistantMessage,
  createStubCompactionPreparation,
  createStubExtensionContext,
  createStubLogger,
  createStubSessionBeforeCompactEvent,
  createStubSessionShutdownEvent,
  createStubTurnEndEvent,
  loadTestExtension,
} from "./test-helpers";

test("summarizes edited messages through the session projection", async () => {
  const sessionManager = createTestSession();
  const firstEntry = sessionManager.getBranch()[0];
  assert.ok(firstEntry);
  sessionManager.appendContextEdit(firstEntry.id, { content: "replacement" });
  let preparation: BackgroundCompactionPreparation | undefined;
  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: createTestSettings(),
      summarize: async (nextPreparation) => {
        preparation = nextPreparation;
        return undefined;
      },
    }),
  );

  const turnEnd = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEnd);
  await turnEnd(createStubTurnEndEvent(), createTestContext(sessionManager));
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

  assert.ok(preparation);
  assert.equal(
    preparation.messagesToSummarize.some(
      (message) => message.role === "user" && message.content === "replacement",
    ),
    true,
  );
});

test("discards a background summary when a summarized message is omitted", async () => {
  const sessionManager = createTestSession();
  let preparation: BackgroundCompactionPreparation | undefined;
  let backgroundSignal: AbortSignal | undefined;
  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: createTestSettings(),
      summarize: async (nextPreparation, _context, signal) => {
        preparation = nextPreparation;
        backgroundSignal = signal;
        return {
          summary: "stale summary",
          firstKeptEntryId: nextPreparation.firstKeptEntryId,
          tokensBefore: nextPreparation.tokensBefore,
        };
      },
    }),
  );
  const context = createTestContext(sessionManager);
  const turnEnd = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEnd);
  await turnEnd(createStubTurnEndEvent(), context);
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  assert.ok(preparation);
  const firstEntry = sessionManager.getBranch()[0];
  assert.ok(firstEntry);
  sessionManager.appendContextEdit(firstEntry.id, null);

  const beforeCompact = ext.handlers.get("session_before_compact")?.[0];
  assert.ok(beforeCompact);
  const result = await beforeCompact(
    createStubSessionBeforeCompactEvent({
      preparation,
      branchEntries: sessionManager.getBranch(),
    }),
    context,
  );

  assert.equal(result, undefined);
  assert.equal(backgroundSignal?.aborted, true);
});

test("cancels background work after an edit even below the compaction threshold", async () => {
  const sessionManager = createTestSession();
  let backgroundSignal: AbortSignal | undefined;
  let summarizeCalls = 0;
  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: createTestSettings(),
      summarize: async (_preparation, _context, signal) => {
        summarizeCalls += 1;
        backgroundSignal = signal;
        return undefined;
      },
    }),
  );
  const context = createTestContext(sessionManager);
  const turnEnd = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEnd);
  void turnEnd(createStubTurnEndEvent(), context);
  assert.equal(backgroundSignal?.aborted, false);
  const firstEntry = sessionManager.getBranch()[0];
  assert.ok(firstEntry);
  sessionManager.appendContextEdit(firstEntry.id, null);
  context.getContextUsage = () => ({ tokens: 0, contextWindow: 100_000, percent: 0 });

  void turnEnd(createStubTurnEndEvent(), context);

  assert.equal(backgroundSignal?.aborted, true);
  assert.equal(summarizeCalls, 1);
});

test("keeps a pending summary when an edit targets an entry past the cut", async () => {
  const sessionManager = createTestSession();
  let preparation: BackgroundCompactionPreparation | undefined;
  let backgroundSignal: AbortSignal | undefined;
  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: createTestSettings(),
      summarize: async (nextPreparation, _context, signal) => {
        preparation = nextPreparation;
        backgroundSignal = signal;
        return {
          summary: "fresh summary",
          firstKeptEntryId: nextPreparation.firstKeptEntryId,
          tokensBefore: nextPreparation.tokensBefore,
        };
      },
    }),
  );
  const context = createTestContext(sessionManager);
  const turnEnd = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEnd);
  await turnEnd(createStubTurnEndEvent(), context);
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  assert.ok(preparation);
  assert.equal(backgroundSignal?.aborted, false);

  sessionManager.appendMessage(
    createStubAssistantMessage({ content: [{ type: "text", text: "newer message" }] }),
  );
  const branch = sessionManager.getBranch();
  const cutIndex = branch.findIndex((entry) => entry.id === preparation?.firstKeptEntryId);
  const afterCut = cutIndex >= 0 ? branch[cutIndex + 1] : undefined;
  assert.ok(afterCut);
  sessionManager.appendContextEdit(afterCut.id, { content: "edited after the cut" });
  context.getContextUsage = () => ({ tokens: 0, contextWindow: 1000, percent: 0 });

  await turnEnd(createStubTurnEndEvent(), context);

  assert.equal(backgroundSignal?.aborted, false);
  const beforeCompact = ext.handlers.get("session_before_compact")?.[0];
  assert.ok(beforeCompact);
  const result = await beforeCompact(
    createStubSessionBeforeCompactEvent({
      preparation,
      branchEntries: sessionManager.getBranch(),
    }),
    context,
  );
  assert.ok(isRecord(result) && isRecord(result.compaction));
});

test("invokes the injected handoff summarizer and cancels pending background work", async () => {
  const sessionManager = createTestSession();
  const secondEntry = sessionManager.getBranch()[1];
  assert.ok(secondEntry);
  let backgroundSignal: AbortSignal | undefined;
  let handoffPreparation: BackgroundCompactionPreparation | undefined;
  let handoffCalls = 0;
  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: createTestSettings(),
      summarize: async (_preparation, _context, signal) => {
        backgroundSignal = signal;
        return undefined;
      },
      handoff: {
        instructions: "handoff",
        summarize: async (preparation) => {
          handoffCalls += 1;
          handoffPreparation = preparation;
          return {
            summary: "handoff summary",
            firstKeptEntryId: preparation.firstKeptEntryId,
            tokensBefore: preparation.tokensBefore,
          };
        },
      },
    }),
  );
  const context = createTestContext(sessionManager);
  const turnEnd = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEnd);
  void turnEnd(createStubTurnEndEvent(), context);
  assert.equal(backgroundSignal?.aborted, false);
  const preparation = createStubCompactionPreparation({
    firstKeptEntryId: secondEntry.id,
    settings: createTestSettings().getCompactionSettings(),
  });
  const beforeCompact = ext.handlers.get("session_before_compact")?.[0];
  assert.ok(beforeCompact);
  const result = await beforeCompact(
    createStubSessionBeforeCompactEvent({
      customInstructions: "handoff",
      preparation,
      branchEntries: sessionManager.getBranch(),
    }),
    context,
  );

  assert.equal(handoffCalls, 1);
  assert.equal(handoffPreparation, preparation);
  assert.equal(backgroundSignal?.aborted, true);
  assert.ok(isRecord(result) && isRecord(result.compaction));
  assert.equal(result.compaction.summary, "handoff summary");
});

test("logs and cancels when the handoff summarizer fails", async () => {
  const sessionManager = createTestSession();
  const logEntries: { readonly meta: Record<string, unknown>; readonly message: string }[] = [];
  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: createTestSettings(),
      logger: createStubLogger(logEntries),
      handoff: {
        instructions: "handoff",
        summarize: async () => {
          throw new Error("handoff failed");
        },
      },
    }),
  );
  const context = createTestContext(sessionManager);
  const beforeCompact = ext.handlers.get("session_before_compact")?.[0];
  assert.ok(beforeCompact);
  const result = await beforeCompact(
    createStubSessionBeforeCompactEvent({
      customInstructions: "handoff",
      preparation: createStubCompactionPreparation(),
      branchEntries: sessionManager.getBranch(),
    }),
    context,
  );

  assert.deepEqual(result, { cancel: true });
  assert.equal(logEntries.length, 1);
  assert.equal(logEntries[0]?.meta.event, "pi_handoff_compaction_failed");
  assert.equal(logEntries[0]?.message, "Failed to summarize the handoff context");
});

test("cancels pending background work on session_shutdown", async () => {
  const sessionManager = createTestSession();
  let backgroundSignal: AbortSignal | undefined;
  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: createTestSettings(),
      summarize: async (_preparation, _context, signal) => {
        backgroundSignal = signal;
        return undefined;
      },
    }),
  );
  const context = createTestContext(sessionManager);
  const turnEnd = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEnd);
  void turnEnd(createStubTurnEndEvent(), context);
  assert.equal(backgroundSignal?.aborted, false);
  const shutdown = ext.handlers.get("session_shutdown")?.[0];
  assert.ok(shutdown);
  await shutdown(createStubSessionShutdownEvent(), context);

  assert.equal(backgroundSignal?.aborted, true);
});

test("isolates pending state between extension instances", async () => {
  const signals: AbortSignal[] = [];
  const factory = createBackgroundCompactionExtension({
    settings: createTestSettings(),
    summarize: async (_preparation, _context, signal) => {
      signals.push(signal);
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return undefined;
    },
  });
  const first = await loadTestExtension(factory);
  const second = await loadTestExtension(factory);
  const firstContext = createTestContext(createTestSession());
  const secondContext = createTestContext(createTestSession());

  const firstTurnEnd = first.handlers.get("turn_end")?.[0];
  assert.ok(firstTurnEnd);
  void firstTurnEnd(createStubTurnEndEvent(), firstContext);
  const firstSignal = signals[0];
  assert.ok(firstSignal);
  assert.equal(firstSignal.aborted, false);

  const secondShutdown = second.handlers.get("session_shutdown")?.[0];
  assert.ok(secondShutdown);
  await secondShutdown(createStubSessionShutdownEvent(), secondContext);
  assert.equal(firstSignal.aborted, false);

  const firstShutdown = first.handlers.get("session_shutdown")?.[0];
  assert.ok(firstShutdown);
  await firstShutdown(createStubSessionShutdownEvent(), firstContext);
  assert.equal(firstSignal.aborted, true);
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function createTestSettings(): SettingsManager {
  return SettingsManager.inMemory({
    compaction: { enabled: true, reserveTokens: 100, keepRecentTokens: 150 },
  });
}

function createTestSession(): SessionManager {
  const sessionManager = SessionManager.inMemory();
  for (let index = 0; index < 4; index += 1) {
    sessionManager.appendMessage({
      role: "user",
      content: `message ${index} `.repeat(100),
      timestamp: Date.now(),
    });
  }
  return sessionManager;
}

function createTestContext(sessionManager: SessionManager): ExtensionContext {
  return createStubExtensionContext({
    sessionManager,
    getContextUsage: () => ({ tokens: 1000, contextWindow: 1000, percent: 100 }),
  });
}
