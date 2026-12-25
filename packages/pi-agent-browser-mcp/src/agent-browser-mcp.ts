import { mkdirSync } from "node:fs";

import type {
  ExtensionFactory,
  McpExposure,
  McpServerConfig,
} from "@earendil-works/pi-coding-agent";

/** Format: Tools of the default server are named `mcp__agent_browser__<tool>`. */
export const AGENT_BROWSER_MCP_SERVER_NAME = "agent_browser";

/** Why: Keeps a single page read from filling the agent's context. */
const MAX_PAGE_OUTPUT_CHARS = 20_000;

/** Why: Gives the model time to read a snapshot before the daemon exits. */
const DAEMON_IDLE_TIMEOUT_MS = 10 * 60 * 1_000;

/** Why: Keeps daemons apart from agent-browser sessions started by hand. */
const DEFAULT_NAMESPACE = "klein";

const DEFAULT_COMMAND = "agent-browser";
const DEFAULT_ARGS: readonly string[] = ["mcp", "--tools", "core"];
const DEFAULT_EXPOSURE: McpExposure = "deferred";
const DEFAULT_DESCRIPTION =
  "Drive a real Chrome window on a virtual display: open pages, read them, click, fill forms, wait for content, and take screenshots.";
const DEFAULT_TIMEOUT_SECONDS = 120;

export interface AgentBrowserMcpOptions {
  readonly session: string;
  readonly profileDirectory: string;
  readonly display?: string;
  readonly namespace?: string;
  readonly serverName?: string;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly exposure?: McpExposure;
  readonly description?: string;
  readonly timeoutSeconds?: number;
  readonly maxOutputChars?: number;
  readonly idleTimeoutMs?: number;
  readonly environment?: Readonly<Record<string, string>>;
}

export function createAgentBrowserEnvironment(
  options: AgentBrowserMcpOptions,
): Readonly<Record<string, string>> {
  return {
    AGENT_BROWSER_SESSION: options.session,
    AGENT_BROWSER_PROFILE: options.profileDirectory,
    AGENT_BROWSER_NAMESPACE: options.namespace ?? DEFAULT_NAMESPACE,
    ...(options.display === undefined
      ? {}
      : { AGENT_BROWSER_HEADED: "1", DISPLAY: options.display }),
    AGENT_BROWSER_CONTENT_BOUNDARIES: "1",
    AGENT_BROWSER_MAX_OUTPUT: String(options.maxOutputChars ?? MAX_PAGE_OUTPUT_CHARS),
    AGENT_BROWSER_IDLE_TIMEOUT_MS: String(options.idleTimeoutMs ?? DAEMON_IDLE_TIMEOUT_MS),
  };
}

export function createAgentBrowserShellEnvironment(
  profileDirectory: string,
  display?: string,
): Readonly<Record<string, string>> {
  return {
    AGENT_BROWSER_PROFILE: profileDirectory,
    ...(display === undefined ? {} : { DISPLAY: display }),
  };
}

function mergeEnvironment(
  generated: Readonly<Record<string, string>>,
  extra: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  return extra === undefined ? { ...generated } : { ...extra, ...generated };
}

export function createAgentBrowserMcpConfig(options: AgentBrowserMcpOptions): McpServerConfig {
  return {
    command: options.command ?? DEFAULT_COMMAND,
    args: [...(options.args ?? DEFAULT_ARGS)],
    // Why: Extra environment entries add to the generated mapping without replacing it.
    env: mergeEnvironment(createAgentBrowserEnvironment(options), options.environment),
    exposure: options.exposure ?? DEFAULT_EXPOSURE,
    description: options.description ?? DEFAULT_DESCRIPTION,
    timeout: options.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS,
  };
}

export function createAgentBrowserMcpExtension(options: AgentBrowserMcpOptions): ExtensionFactory {
  return (pi) => {
    mkdirSync(options.profileDirectory, { recursive: true, mode: 0o700 });
    pi.registerMcpServer(
      options.serverName ?? AGENT_BROWSER_MCP_SERVER_NAME,
      createAgentBrowserMcpConfig(options),
    );
  };
}
