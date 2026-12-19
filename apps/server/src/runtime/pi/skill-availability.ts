import { AGENT_BROWSER_MCP_SERVER_NAME } from "./agent-browser-mcp";
import { ToolAuthorization, type ToolPermissions } from "./tool-permissions";

export type SkillToolRequirement = "browser" | "coding";
export type SkillAudience = "conversation" | "worker" | "coding";

export interface SkillToolAvailability {
  readonly browser: boolean;
  readonly coding: boolean;
}

export interface SkillAudienceCapabilities {
  readonly conversation: SkillToolAvailability;
  readonly ownerWorker: SkillToolAvailability;
  readonly linkedUserWorker: SkillToolAvailability;
}

const SKILL_REQUIREMENTS: Readonly<Record<string, SkillToolRequirement>> = {
  "browser-use": "browser",
  "coding-task": "coding",
  "self-improvement": "coding",
  writing: "coding",
};

const CONVERSATION_ONLY_SKILLS = new Set(["honkai-character-dialogue", "location"]);
const CODING_EXCLUDED_SKILLS = new Set(["capability-guide", "curiosity"]);
const OWNER_ONLY_SKILLS = new Set(["curiosity", "location"]);

export function skillRequirements(name: string): readonly SkillToolRequirement[] {
  const requirement = SKILL_REQUIREMENTS[name];
  return requirement ? [requirement] : [];
}

export function excludedSkillNamesFor(
  availability: SkillToolAvailability,
  audience?: SkillAudience,
  options?: { readonly ownerFeaturesAllowed?: boolean },
): ReadonlySet<string> {
  const excluded = Object.entries(SKILL_REQUIREMENTS)
    .filter(([, requirement]) => !availability[requirement])
    .map(([name]) => name);
  if (audience && audience !== "conversation") {
    for (const name of CONVERSATION_ONLY_SKILLS) excluded.push(name);
  }
  if (audience === "coding") {
    for (const name of CODING_EXCLUDED_SKILLS) excluded.push(name);
  }
  if (options?.ownerFeaturesAllowed === false) {
    for (const name of OWNER_ONLY_SKILLS) excluded.push(name);
  }
  return new Set(excluded);
}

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
