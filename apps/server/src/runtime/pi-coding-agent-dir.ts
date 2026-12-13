import { resolve } from "node:path";

// Protocol: Pi resolves its config, credentials, and logs through this environment variable.
export function setPiCodingAgentDir(agentDir: string): string {
  const resolvedAgentDir = resolve(agentDir);
  process.env.PI_CODING_AGENT_DIR = resolvedAgentDir;
  return resolvedAgentDir;
}
