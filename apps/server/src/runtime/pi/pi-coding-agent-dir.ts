import { resolve } from "node:path";

// Protocol: Pi resolves its config, credentials, and logs through this environment variable.
export function setPiCodingAgentDir(
  agentDir: string,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const resolvedAgentDir = resolve(agentDir);
  environment.PI_CODING_AGENT_DIR = resolvedAgentDir;
  return resolvedAgentDir;
}
