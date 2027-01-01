import { AGENT_BROWSER_MCP_SERVER_NAME } from "@klein/pi-agent-browser-mcp";
import { ToolAuthorization, type ToolPermissions } from "./pi-tool-permissions";
import type { SkillAudienceCapabilities } from "@shared/model/skills/skill-availability";

export {
  excludedSkillNamesFor,
  skillRequirements,
  type SkillAudience,
  type SkillAudienceCapabilities,
  type SkillToolAvailability,
  type SkillToolRequirement,
} from "@shared/model/skills/skill-availability";

export function resolveSkillAudienceCapabilities(
  permissions: ToolPermissions = {},
  ownerConfigured = true,
): SkillAudienceCapabilities {
  const owner = new ToolAuthorization("owner", permissions, undefined, {
    [AGENT_BROWSER_MCP_SERVER_NAME]: "user",
  });
  const linkedUser = new ToolAuthorization("user", permissions, undefined, {
    [AGENT_BROWSER_MCP_SERVER_NAME]: "user",
  });

  return {
    conversation: { browser: false, coding: false },
    ownerWorker: {
      browser: ownerConfigured && owner.allowsServer(AGENT_BROWSER_MCP_SERVER_NAME),
      coding: ownerConfigured && owner.allowsTool("coding_session_start"),
    },
    linkedUserWorker: {
      browser: linkedUser.allowsServer(AGENT_BROWSER_MCP_SERVER_NAME),
      coding: false,
    },
  };
}
