import { Type } from "typebox";

import { defineTool, SessionManager } from "@earendil-works/pi-coding-agent";
import { type TranscriptContext } from "@earendil-works/pi-ai";

import { createStubAssistantMessage, createStubExtensionContext } from "./pi-test-helpers";

export function assistantTexts(context: TranscriptContext): string[] {
  return context.messages
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.content.filter((block) => block.type === "text"))
    .map((block) => block.text);
}

export function makeWorkerStart() {
  return defineTool({
    name: "worker_start",
    label: "Start Worker",
    description: "Start a worker",
    parameters: Type.Object({ prompt: Type.String() }),
    async execute() {
      return { content: [{ type: "text", text: "ok" }], details: {} };
    },
  });
}

export function makeCodingSessionStart() {
  return defineTool({
    name: "coding_session_start",
    label: "Start Coding Session",
    description: "Start a coding session",
    parameters: Type.Object({ message: Type.String() }),
    async execute() {
      return { content: [{ type: "text", text: "ok" }], details: {} };
    },
  });
}

export function makeSurfaceTool(name: "discord_send" | "discord_speak") {
  return {
    name,
    label: name,
    description: name,
    parameters: Type.Object({ content: Type.String() }),
    surface: true,
    primarySurface: true,
    async execute() {
      return { content: [{ type: "text" as const, text: "ok" }], details: {} };
    },
  };
}

export function createSessionManagerStub() {
  const entries: Array<{ customType: string; data: unknown }> = [];
  return {
    entries,
    getSessionId: () => "stub-session",
    getBranch: () => [],
    buildSessionContext: () => ({ messages: [], thinkingLevel: "off", model: null }),
    appendCustomEntry(customType: string, data?: unknown) {
      entries.push({ customType, data });
      return `entry-${entries.length}`;
    },
  };
}

export function createTestContext(sessionManager: SessionManager) {
  return createStubExtensionContext({
    sessionManager,
    getContextUsage: () => ({ tokens: 1000, contextWindow: 1000, percent: 100 }),
  });
}

export function createTestSession(): SessionManager {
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

export function appendTestConversation(sessionManager: SessionManager): void {
  sessionManager.appendMessage({
    role: "user",
    content: "hello",
    timestamp: Date.now(),
  });
  sessionManager.appendMessage(
    createStubAssistantMessage({
      content: [{ type: "text", text: "hello" }],
      api: "openai-completions",
      provider: "opencode-go",
      model: "kimi-k3",
      timestamp: Date.now(),
    }),
  );
}
