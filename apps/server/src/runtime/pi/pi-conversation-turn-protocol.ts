import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

import type { AgentTool } from "@agents/core/agent-tool";
import { CONVERSATION_TURN_PROTOCOL_CUSTOM_TYPE } from "@shared/model/session/session-custom-types";

/**
 * Protocol: Every completed conversation run must end with a successful Discord surface delivery tool call or a
 * successful silent-tool call; assistant text is never delivered to Discord.
 * Why: Delivery is tracked from `tool_result` because codemode-nested calls emit it too, and state resets on
 * `before_agent_start` only because `agent.continue()` re-emits `agent_start` within the same run.
 */
export function createConversationTurnProtocolExtension(
  surfaceTools: readonly AgentTool[],
  silentToolName: string,
): ExtensionFactory {
  const deliveryToolNames = new Set(
    surfaceTools.filter((tool) => tool.surface === true).map((tool) => tool.name),
  );
  const primarySurfaceToolName =
    surfaceTools.find((tool) => tool.surface === true && tool.primarySurface === true)?.name ??
    surfaceTools.find((tool) => tool.surface === true)?.name ??
    "a Discord surface tool";

  return (pi) => {
    let delivered = false;
    let silenced = false;
    let recovered = false;

    pi.on("before_agent_start", () => {
      delivered = false;
      silenced = false;
      recovered = false;
    });

    pi.on("tool_result", (event) => {
      if (event.isError) return;
      if (deliveryToolNames.has(event.toolName)) delivered = true;
      if (event.toolName === silentToolName) silenced = true;
    });

    pi.on("agent_before_settle", (event) => {
      if (event.outcome !== "completed" || recovered || delivered || silenced) return undefined;
      recovered = true;
      return {
        entries: [
          ...event.entries,
          {
            type: "custom_message" as const,
            customType: CONVERSATION_TURN_PROTOCOL_CUSTOM_TYPE,
            content: formatRecoveryMessage(primarySurfaceToolName, silentToolName),
            display: false,
          },
        ],
        continue: true,
      };
    });
  };
}

function formatRecoveryMessage(primarySurfaceToolName: string, silentToolName: string): string {
  return [
    "<turn-delivery-status>",
    `This turn ended without a successful Discord surface tool call or a successful \`${silentToolName}\` call. Assistant text is never delivered to Discord.`,
    `Call \`${primarySurfaceToolName}\` now to deliver your reply, or call \`${silentToolName}\` if no reply is needed.`,
    "</turn-delivery-status>",
  ].join("\n");
}
