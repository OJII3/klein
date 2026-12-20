import { setPiCodingAgentDir } from "@runtime/pi-coding-agent-dir";
import { runPiMcpCommand } from "@runtime/pi/pi-internals";

import { loadConfig } from "./config";

export interface McpCommandIo {
  log: (message: string) => void;
  error: (message: string) => void;
  openUrl?: (url: string) => void;
}

/**
 * Why: `klein mcp <add|remove|list|login|logout>`: Pi owns the MCP servers, their sign-in flow, and
 * their credentials. This only points them at Klein's agent directory.
 */
export async function runMcpCommand(
  args: readonly string[],
  io: McpCommandIo = consoleIo,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const config = await loadConfig(undefined, environment);
  const agentDir = setPiCodingAgentDir(config.runtime.agentDir, environment);
  return runPiMcpCommand([...args], {
    cwd: process.cwd(),
    agentDir,
    ...(io.openUrl ? { openUrl: io.openUrl } : {}),
    log: io.log,
    error: io.error,
  });
}

const consoleIo: McpCommandIo = {
  log: (message) => console.log(message),
  error: (message) => console.error(message),
};
