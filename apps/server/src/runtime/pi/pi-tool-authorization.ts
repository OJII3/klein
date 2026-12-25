import type { AgentRole } from "@agents/core/agent-role";
import { AGENT_BROWSER_MCP_SERVER_NAME } from "@klein/pi-agent-browser-mcp";
import { enablesAgentBrowser } from "./agent-browser-mcp";
import type { PiTool } from "./pi-tool";
import type { ToolAuthorization } from "./tool-permissions";

/**
 * Why: `secret_run` must stay gated on `bash`, and `site_login` additionally needs
 * the browser MCP server, on top of the per-tool session authorization.
 */
export function filterAuthorizedTools(
  tools: readonly PiTool[],
  authorization: ToolAuthorization,
  context: { readonly role: AgentRole; readonly linkedUserId: string | undefined },
): PiTool[] {
  return tools.filter(
    (tool) =>
      authorization.allowsTool(tool.name) &&
      (tool.name !== "secret_run" || authorization.allowsTool("bash")) &&
      (tool.name !== "site_login" ||
        (enablesAgentBrowser(context.role, context.linkedUserId) &&
          authorization.allowsServer(AGENT_BROWSER_MCP_SERVER_NAME))),
  );
}

export function isInitialActiveCustomTool(tool: PiTool): boolean {
  const exposure = tool.exposure ?? "direct";
  return tool.defaultActive !== false && (exposure === "direct" || exposure === "model-only");
}

export function withWatchToolDeclarations(
  tools: readonly PiTool[],
  watchToolSection: string | undefined,
): PiTool[] {
  if (!watchToolSection) return [...tools];
  return tools.map((tool) => {
    if (tool.name !== "watch_add" && tool.name !== "watch_update") return tool;
    return {
      ...tool,
      description: `${tool.description}\n\n${watchToolSection}`,
    };
  });
}
