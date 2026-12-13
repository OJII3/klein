import { loadMcpConfig, type LoadedPiMcpConfig } from "./pi-internals";

/**
 * Security: MCP servers belong to Klein's agent directory, never to a session's working
 * directory. Worker sessions run in a linked user's writable workspace, so
 * trusting project configs there would let that user start a host process.
 */
export function loadKleinMcpConfig(agentDir: string): LoadedPiMcpConfig {
  return loadMcpConfig({ agentDir, cwd: process.cwd(), projectTrusted: false });
}
