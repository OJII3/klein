import assert from "node:assert/strict";
import test from "node:test";

import type { UserMessage } from "@earendil-works/pi-ai";
import { SessionManager, type ContextEvent } from "@earendil-works/pi-coding-agent";

import {
  createStubAssistantMessage,
  createStubExtensionContext,
  extractContextMessagesResult,
  loadTestExtension,
} from "./pi-test-helpers";
import {
  createTurnContextExtension,
  renderTurnContext,
  TURN_CONTEXT_CUSTOM_TYPE,
} from "./pi-turn-context";

type RequestMessage = ContextEvent["messages"][number];

test("renders turn context in a stable order", () => {
  assert.equal(
    renderTurnContext({
      userMemory: "user context",
      blocks: [
        { name: "shared-memory", content: "guild context" },
        { name: "channel-rule", content: "channel rule" },
      ],
    }),
    [
      "<user-memory>\nuser context\n</user-memory>",
      "<shared-memory>\nguild context\n</shared-memory>",
      "<channel-rule>\nchannel rule\n</channel-rule>",
    ].join("\n\n"),
  );
});

test("renders nothing for an empty turn context", () => {
  assert.equal(renderTurnContext({}), undefined);
});

test("reconstructs each turn context before its own user message", async () => {
  const sessionManager = SessionManager.inMemory();
  const firstContextTimestamp = appendTurnContext(sessionManager, "first context");
  const firstUser = userMessage("first", 1);
  sessionManager.appendMessage(firstUser);
  const assistant = createStubAssistantMessage({ timestamp: 2 });
  sessionManager.appendMessage(assistant);
  const secondContextTimestamp = appendTurnContext(sessionManager, "second context");
  const secondUser = userMessage("second", 3);
  sessionManager.appendMessage(secondUser);

  const result = await applyTurnContext(sessionManager);
  const resultMessages = extractContextMessagesResult(result);

  assert.deepEqual(resultMessages, [
    contextMessage("first context", firstContextTimestamp),
    firstUser,
    assistant,
    contextMessage("second context", secondContextTimestamp),
    secondUser,
  ]);
});

test("clears context after an empty entry until the next turn context", async () => {
  const sessionManager = SessionManager.inMemory();
  const firstContextTimestamp = appendTurnContext(sessionManager, "first context");
  const firstUser = userMessage("first", 1);
  sessionManager.appendMessage(firstUser);
  const firstAssistant = createStubAssistantMessage({ timestamp: 2 });
  sessionManager.appendMessage(firstAssistant);

  appendTurnContext(sessionManager, undefined);
  const secondUser = userMessage("second", 3);
  sessionManager.appendMessage(secondUser);
  const secondAssistant = createStubAssistantMessage({ timestamp: 4 });
  sessionManager.appendMessage(secondAssistant);
  const unclearedUser = userMessage("steer", 5);
  sessionManager.appendMessage(unclearedUser);

  const nextContextTimestamp = appendTurnContext(sessionManager, "next context");
  const nextUser = userMessage("third", 6);
  sessionManager.appendMessage(nextUser);

  const result = await applyTurnContext(sessionManager);
  const resultMessages = extractContextMessagesResult(result);

  assert.deepEqual(resultMessages, [
    contextMessage("first context", firstContextTimestamp),
    firstUser,
    firstAssistant,
    secondUser,
    secondAssistant,
    unclearedUser,
    contextMessage("next context", nextContextTimestamp),
    nextUser,
  ]);
});

test("reuses the latest preceding context for a user message without its own entry", async () => {
  const sessionManager = SessionManager.inMemory();
  const contextTimestamp = appendTurnContext(sessionManager, "first context");
  const firstUser = userMessage("first", 1);
  sessionManager.appendMessage(firstUser);
  const assistant = createStubAssistantMessage({ timestamp: 2 });
  sessionManager.appendMessage(assistant);
  const steerUser = userMessage("steer", 3);
  sessionManager.appendMessage(steerUser);

  const result = await applyTurnContext(sessionManager);
  const resultMessages = extractContextMessagesResult(result);

  assert.deepEqual(resultMessages, [
    contextMessage("first context", contextTimestamp),
    firstUser,
    assistant,
    contextMessage("first context", contextTimestamp),
    steerUser,
  ]);
});

test("keeps earlier request messages as a stable prefix across turns", async () => {
  const sessionManager = SessionManager.inMemory();
  appendTurnContext(sessionManager, "first context");
  const firstUser = userMessage("first", 1);
  sessionManager.appendMessage(firstUser);
  const firstRequest = extractContextMessagesResult(await applyTurnContext(sessionManager));

  const assistant = createStubAssistantMessage({ timestamp: 2 });
  sessionManager.appendMessage(assistant);
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 5);
  });
  const secondContextTimestamp = appendTurnContext(sessionManager, "second context");
  const secondUser = userMessage("second", 3);
  sessionManager.appendMessage(secondUser);
  const secondRequest = extractContextMessagesResult(await applyTurnContext(sessionManager));

  assert.ok(secondRequest.length > firstRequest.length);
  assert.deepEqual(secondRequest.slice(0, firstRequest.length), firstRequest);
  assert.deepEqual(secondRequest, [
    ...firstRequest,
    assistant,
    contextMessage("second context", secondContextTimestamp),
    secondUser,
  ]);
});

test("keeps the context preceding the first kept user after compaction", async () => {
  const sessionManager = SessionManager.inMemory();
  appendTurnContext(sessionManager, "older context");
  sessionManager.appendMessage(userMessage("first", 1));
  sessionManager.appendMessage(createStubAssistantMessage({ timestamp: 2 }));

  const keptContextTimestamp = appendTurnContext(sessionManager, "kept context");
  const keptUser = userMessage("second", 3);
  const keptUserId = sessionManager.appendMessage(keptUser);
  sessionManager.appendMessage(createStubAssistantMessage({ timestamp: 4 }));

  sessionManager.appendCompaction("summary of earlier turns", keptUserId, 100);
  const newerContextTimestamp = appendTurnContext(sessionManager, "newer context");
  const newerUser = userMessage("third", 5);
  sessionManager.appendMessage(newerUser);

  const projected = requestMessages(sessionManager);
  const result = await applyTurnContext(sessionManager);
  const resultMessages = extractContextMessagesResult(result);

  assert.deepEqual(resultMessages, [
    projected[0],
    contextMessage("kept context", keptContextTimestamp),
    projected[1],
    projected[2],
    contextMessage("newer context", newerContextTimestamp),
    projected[3],
  ]);
});

test("replaces legacy turn context messages without duplicating contexts", async () => {
  const sessionManager = SessionManager.inMemory();
  const firstContextTimestamp = appendTurnContext(sessionManager, "first context");
  const firstUser = userMessage("first", 1);
  sessionManager.appendMessage(firstUser);
  sessionManager.appendCustomMessageEntry(TURN_CONTEXT_CUSTOM_TYPE, "legacy context", false);
  const assistant = createStubAssistantMessage({ timestamp: 2 });
  sessionManager.appendMessage(assistant);
  const secondContextTimestamp = appendTurnContext(sessionManager, "second context");
  const secondUser = userMessage("second", 3);
  sessionManager.appendMessage(secondUser);

  const result = await applyTurnContext(sessionManager);
  const resultMessages = extractContextMessagesResult(result);

  assert.deepEqual(resultMessages, [
    contextMessage("first context", firstContextTimestamp),
    firstUser,
    assistant,
    contextMessage("second context", secondContextTimestamp),
    secondUser,
  ]);
  assert.equal(
    resultMessages.filter(
      (message) => message.role === "custom" && message.customType === TURN_CONTEXT_CUSTOM_TYPE,
    ).length,
    2,
  );
});

test("removes legacy turn context messages when no turn context entries exist", async () => {
  const sessionManager = SessionManager.inMemory();
  const firstUser = userMessage("first", 1);
  sessionManager.appendMessage(firstUser);
  sessionManager.appendCustomMessageEntry(TURN_CONTEXT_CUSTOM_TYPE, "legacy context", false);

  const result = await applyTurnContext(sessionManager);

  assert.deepEqual(extractContextMessagesResult(result), [firstUser]);
});

test("leaves messages untouched when there is no turn context entry", async () => {
  const messages: ContextEvent["messages"] = [
    { role: "user", content: "first", timestamp: 1 },
    { role: "user", content: "second", timestamp: 2 },
  ];
  const ext = await loadTestExtension(createTurnContextExtension());
  const handler = ext.handlers.get("context")?.[0];
  assert.ok(handler);
  const result = await handler(
    { type: "context", messages },
    createStubExtensionContext({ sessionManager: SessionManager.inMemory() }),
  );

  assert.equal(result, undefined);
});

test("skips injection when the request's user messages do not match the session projection", async () => {
  const sessionManager = SessionManager.inMemory();
  appendTurnContext(sessionManager, "first context");
  const firstUser = userMessage("first", 1);
  sessionManager.appendMessage(firstUser);

  const result = await applyTurnContext(sessionManager, [firstUser, userMessage("unexpected", 2)]);

  assert.equal(result, undefined);
});

function userMessage(text: string, timestamp: number): UserMessage {
  return {
    role: "user",
    content: [{ type: "text", text }],
    timestamp,
  };
}

function contextMessage(content: string, timestamp: number): RequestMessage {
  return {
    role: "custom",
    customType: TURN_CONTEXT_CUSTOM_TYPE,
    content,
    display: false,
    timestamp,
  };
}

function appendTurnContext(sessionManager: SessionManager, content: string | undefined): number {
  const id = sessionManager.appendCustomEntry(TURN_CONTEXT_CUSTOM_TYPE, { content });
  const entry = sessionManager.getEntry(id);
  assert.ok(entry);
  return new Date(entry.timestamp).getTime();
}

function requestMessages(sessionManager: SessionManager): ContextEvent["messages"] {
  return sessionManager
    .buildSessionProjection()
    .messages.filter((message) => message.role !== "system");
}

async function applyTurnContext(
  sessionManager: SessionManager,
  messages: ContextEvent["messages"] = requestMessages(sessionManager),
) {
  const ext = await loadTestExtension(createTurnContextExtension());
  const handler = ext.handlers.get("context")?.[0];
  assert.ok(handler);
  return handler({ type: "context", messages }, createStubExtensionContext({ sessionManager }));
}
