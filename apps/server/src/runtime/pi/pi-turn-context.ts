import type { ContextEvent, ExtensionFactory, SessionEntry } from "@earendil-works/pi-coding-agent";

import type { AgentTurnContext } from "@agents/core/agent-turn";
import { TURN_CONTEXT_CUSTOM_TYPE } from "@shared/model/session/session-custom-types";
import { isRecord } from "@shared/kernel/type-guards";

export { TURN_CONTEXT_CUSTOM_TYPE };

export function renderTurnContext(context: AgentTurnContext): string | undefined {
  const formatted = [
    context.userMemory ? `<user-memory>\n${context.userMemory}\n</user-memory>` : undefined,
    ...(context.blocks ?? []).map((block) => `<${block.name}>\n${block.content}\n</${block.name}>`),
  ]
    .filter((block): block is string => block !== undefined)
    .join("\n\n");

  return formatted || undefined;
}

/**
 * Why: Reconstructs every active turn context immediately before its own user message so each
 * request only appends to the previous one and the provider prefix cache stays stable. Turn
 * contexts remain state-only custom entries; empty entries clear the context until the next
 * turn-context entry, and user messages without a new entry (such as steers) reuse the latest
 * preceding context.
 */
export function createTurnContextExtension(): ExtensionFactory {
  return (pi) => {
    pi.on("context", (event, ctx) => {
      const original = event.messages;
      const messages = original.filter(
        (message) =>
          !(message.role === "custom" && message.customType === TURN_CONTEXT_CUSTOM_TYPE),
      );
      let changed = messages.length !== original.length;

      const visibleUsers = ctx.sessionManager
        .buildSessionProjection()
        .entries.filter(
          ({ sourceEntry, messages: projected }) =>
            sourceEntry.type === "message" &&
            sourceEntry.message.role === "user" &&
            projected.some((message) => message.role === "user"),
        );
      if (visibleUsers.length === 0) {
        return changed ? { messages } : undefined;
      }
      // Protocol: Pairing the projection's visible users with the request's user messages is positional, so a different count means another transform changed the request shape.
      if (messages.filter((message) => message.role === "user").length !== visibleUsers.length) {
        return changed ? { messages } : undefined;
      }

      const visibleUserIds = new Set(visibleUsers.map(({ sourceEntry }) => sourceEntry.id));
      const contextsByUserId = new Map<string, { content: string; timestamp: number }>();
      let current: { content: string; timestamp: number } | undefined;
      for (const entry of ctx.sessionManager.getBranch()) {
        if (entry.type === "custom" && entry.customType === TURN_CONTEXT_CUSTOM_TYPE) {
          const content = readTurnContextEntry(entry);
          current = content
            ? { content, timestamp: new Date(entry.timestamp).getTime() }
            : undefined;
          continue;
        }
        if (visibleUserIds.has(entry.id) && current) {
          contextsByUserId.set(entry.id, current);
        }
      }

      let userIndex = 0;
      const next: ContextEvent["messages"] = [];
      for (const message of messages) {
        if (message.role === "user") {
          const visibleUser = visibleUsers[userIndex];
          userIndex += 1;
          const context = visibleUser
            ? contextsByUserId.get(visibleUser.sourceEntry.id)
            : undefined;
          if (context) {
            next.push({
              role: "custom",
              customType: TURN_CONTEXT_CUSTOM_TYPE,
              content: context.content,
              display: false,
              timestamp: context.timestamp,
            });
            changed = true;
          }
        }
        next.push(message);
      }

      return changed ? { messages: next } : undefined;
    });
  };
}

function readTurnContextEntry(entry: SessionEntry): string | undefined {
  if (entry.type !== "custom" || entry.customType !== TURN_CONTEXT_CUSTOM_TYPE) return undefined;
  if (!isRecord(entry.data)) return undefined;
  return typeof entry.data.content === "string" && entry.data.content.length > 0
    ? entry.data.content
    : undefined;
}
