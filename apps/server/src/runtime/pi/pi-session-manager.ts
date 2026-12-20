import { rm } from "node:fs/promises";
import { resolve } from "node:path";

import {
  SessionManager,
  buildSessionProjection,
  convertToLlm,
} from "@earendil-works/pi-coding-agent";

import type { AgentRole } from "@agents/core/agent-role";
import type { SessionMode } from "@shared/contracts/session-mode";
import { isRecord } from "@shared/kernel/type-guards";

const WORKER_CONTEXT_CUSTOM_TYPE = "klein-worker-inherited-context";

const DEFAULT_AGENT_ROLE: AgentRole = { kind: "conversation" };

export function resolvePiSessionDirectory(
  agentDir: string,
  sessionKey: string,
  role: AgentRole = DEFAULT_AGENT_ROLE,
): string {
  return resolve(agentDir, "sessions", role.kind, encodeURIComponent(sessionKey));
}

export async function deletePiSessionDirectory(
  agentDir: string,
  sessionKey: string,
  role: AgentRole = DEFAULT_AGENT_ROLE,
): Promise<void> {
  await rm(resolvePiSessionDirectory(agentDir, sessionKey, role), { recursive: true, force: true });
}

export function createPiSessionManager(
  agentDir: string,
  sessionKey: string,
  sessionMode: SessionMode,
  cwd = process.cwd(),
  role: AgentRole = DEFAULT_AGENT_ROLE,
): SessionManager {
  const sessionDir = resolvePiSessionDirectory(agentDir, sessionKey, role);

  return sessionMode === "resume"
    ? SessionManager.continueRecent(cwd, sessionDir)
    : SessionManager.create(cwd, sessionDir);
}

/**
 * Why: inherited worker sessions must not see parent tool calls such as `discord_send`
 * or `worker_start`, which would confuse the worker about its own available tools.
 */
export function createInheritedPiSessionManager(
  agentDir: string,
  sessionKey: string,
  cwd: string,
  role: AgentRole,
  sourceSessionFile: string,
): SessionManager {
  const source = SessionManager.open(sourceSessionFile);
  const lastUserEntry = source
    .getBranch()
    .findLast((entry) => entry.type === "message" && entry.message.role === "user");
  if (!lastUserEntry) {
    throw new Error(`Cannot inherit context without a user message: ${sourceSessionFile}`);
  }
  const projectedMessages = convertToLlm(
    buildSessionProjection(source.getEntries(), lastUserEntry.id).messages,
  );
  const inheritedMessages = sanitizeInheritedMessages(projectedMessages);

  const sessionDir = resolvePiSessionDirectory(agentDir, sessionKey, role);
  const sessionManager = SessionManager.create(cwd, sessionDir, {
    parentSession: sourceSessionFile,
  });
  for (const message of inheritedMessages) {
    sessionManager.appendMessage(message);
  }
  sessionManager.appendCustomEntry(WORKER_CONTEXT_CUSTOM_TYPE, { sourceSessionFile });
  return sessionManager;
}

const SURFACE_OUTCOME_MARKERS = new Set([
  "Sent a message to Discord.",
  "Spoke in the Discord voice channel.",
  "Asked a question in Discord.",
  "Sent an image to Discord.",
  "Sent a voice message to Discord.",
]);

function extractSurfaceToolText(name: string, args: unknown): string | undefined {
  if (!isRecord(args)) return undefined;
  if (name === "discord_send" && typeof args.content === "string") return args.content;
  if (name === "discord_speak" && typeof args.text === "string") return args.text;
  if (name === "discord_ask" && typeof args.question === "string") return args.question;
  if (name === "discord_send_image" && typeof args.caption === "string" && args.caption.trim()) {
    return args.caption;
  }
  return undefined;
}

function sanitizeInheritedMessages(
  messages: ReturnType<typeof convertToLlm>,
): ReturnType<typeof convertToLlm> {
  const result: ReturnType<typeof convertToLlm> = [];
  for (const message of messages) {
    if (message.role === "system" || message.role === "toolResult") continue;
    if (message.role !== "assistant") {
      result.push(message);
      continue;
    }

    const textParts: string[] = [];
    for (const block of message.content) {
      if (block.type === "text") {
        const trimmed = block.text.trim();
        if (
          trimmed &&
          !SURFACE_OUTCOME_MARKERS.has(trimmed) &&
          !/^I didn't use \w+, so I stayed silent\.$/u.test(trimmed)
        ) {
          textParts.push(block.text);
        }
      } else if (block.type === "toolCall") {
        const spoken = extractSurfaceToolText(block.name, block.arguments);
        if (spoken?.trim()) textParts.push(spoken);
      }
    }

    if (textParts.length === 0) continue;
    const textContent = textParts.map((text) => ({ type: "text" as const, text }));
    const previous = result.at(-1);
    if (previous?.role === "assistant") {
      previous.content.push(...textContent);
    } else {
      result.push({
        ...message,
        content: textContent,
      });
    }
  }
  return result;
}
