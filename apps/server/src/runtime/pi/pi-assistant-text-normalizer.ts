import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ContextEvent, ExtensionFactory } from "@earendil-works/pi-coding-agent";

import type { AgentTool } from "@agents/core/agent-tool";

/**
 * Why: Replaces the visible text of completed assistant turns with the outcome the model actually produced, so a turn that
 * wrote text without calling a surface tool is not mistaken for a reply on the next request. The active turn is kept
 * intact because a tool call continues it, including when a user steers it.
 */
type AgentMessage = ContextEvent["messages"][number];

export function normalizeCompletedAssistantText<TMessage extends AgentMessage>(
  messages: readonly TMessage[],
  surfaceTools: readonly AgentTool[],
): TMessage[] {
  const surfaceToolNames = new Set(surfaceTools.map((tool) => tool.name));
  const primarySurfaceToolName = surfaceTools.find((tool) => tool.primarySurface === true)?.name;
  const surfaceOutcomes = new Map(
    surfaceTools.flatMap((tool) =>
      tool.surfaceOutcome === undefined ? [] : [[tool.name, tool.surfaceOutcome] as const],
    ),
  );
  let completedTurnIndex = -1;
  let seenUser = false;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (message.role === "user") seenUser = true;
    if (
      seenUser &&
      message.role === "assistant" &&
      !message.content.some((block) => block.type === "toolCall")
    ) {
      completedTurnIndex = index;
      break;
    }
  }

  const normalized: TMessage[] = [];
  const usedSurfaceTools = new Set<string>();
  for (const [index, message] of messages.entries()) {
    if (message.role === "toolResult" && !message.isError) {
      if (surfaceToolNames.has(message.toolName)) {
        usedSurfaceTools.add(message.toolName);
      }
      for (const call of message.nestedCalls?.calls ?? []) {
        if (call.status === "ok" && surfaceToolNames.has(call.name)) {
          usedSurfaceTools.add(call.name);
        }
      }
    }
    if (message.role !== "assistant" || index > completedTurnIndex) {
      normalized.push(message);
      continue;
    }

    const content: AssistantMessage["content"] = message.content.filter(
      (block) => block.type !== "text",
    );
    if (!content.some((block) => block.type === "toolCall")) {
      content.push({
        type: "text",
        text: summarizeSurfaceOutcome(usedSurfaceTools, primarySurfaceToolName, surfaceOutcomes),
      });
      usedSurfaceTools.clear();
    }
    if (content.length > 0) normalized.push({ ...message, content });
  }
  return normalized;
}

function summarizeSurfaceOutcome(
  usedSurfaceTools: ReadonlySet<string>,
  primarySurfaceToolName: string | undefined,
  surfaceOutcomes: ReadonlyMap<string, string>,
): string {
  if (usedSurfaceTools.size > 0) {
    const outcomes = [...usedSurfaceTools].map((name) => surfaceOutcomes.get(name));
    if (outcomes.every((outcome) => outcome !== undefined)) {
      return outcomes.join(" ");
    }
    return "Wrote to the conversation.";
  }
  if (primarySurfaceToolName !== undefined) {
    return `I didn't use ${primarySurfaceToolName}, so I stayed silent.`;
  }
  return "I didn't send anything to the conversation, so I stayed silent.";
}

export function createAssistantTextContextExtension(
  surfaceTools: readonly AgentTool[] = [],
): ExtensionFactory {
  return (pi) => {
    pi.on("context", (event) => {
      return {
        messages: normalizeCompletedAssistantText(event.messages, surfaceTools),
      };
    });
  };
}
