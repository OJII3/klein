import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { ExtensionAPI, McpServerConfig } from "@earendil-works/pi-coding-agent";

import {
  AGENT_BROWSER_MCP_SERVER_NAME,
  createAgentBrowserEnvironment,
  createAgentBrowserMcpConfig,
  createAgentBrowserMcpExtension,
  createAgentBrowserShellEnvironment,
  type AgentBrowserMcpOptions,
} from "./index";

type StdioConfig = Extract<McpServerConfig, { command: string }>;

interface Registration {
  readonly name: string;
  readonly config: McpServerConfig;
}

function createStdioConfig(options: AgentBrowserMcpOptions): StdioConfig {
  const config = createAgentBrowserMcpConfig(options);
  assert.ok("command" in config);
  return config;
}

function environmentOf(config: McpServerConfig): Readonly<Record<string, string>> {
  assert.ok("command" in config);
  assert.ok(config.env !== undefined);
  return config.env;
}

function stubExtensionApi(registrations: Registration[]): ExtensionAPI {
  const api = {
    registerMcpServer(name: string, config: McpServerConfig): void {
      registrations.push({ name, config });
    },
  };
  // Why: The extension only calls registerMcpServer; the rest of ExtensionAPI is irrelevant here.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return api as unknown as ExtensionAPI;
}

async function withTempDirectory(run: (directory: string) => Promise<void> | void): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "klein-browser-profile-"));
  try {
    await run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("registers agent-browser with the core MCP tools", () => {
  const config = createStdioConfig({
    session: "discord-user-123",
    profileDirectory: "/tmp/profiles/123",
    display: ":98",
  });

  assert.equal(config.command, "agent-browser");
  assert.deepEqual(config.args, ["mcp", "--tools", "core"]);
  assert.equal(config.exposure, "deferred");
  assert.equal(config.timeout, 120);
  assert.equal(
    config.description,
    "Drive a real Chrome window on a virtual display: open pages, read them, click, fill forms, wait for content, and take screenshots.",
  );
});

test("names the browser session and profile from the supplied options", () => {
  const environment = environmentOf(
    createStdioConfig({
      session: "discord-user-123",
      profileDirectory: "/tmp/profiles/123",
      display: ":98",
    }),
  );

  assert.equal(environment.AGENT_BROWSER_SESSION, "discord-user-123");
  assert.equal(environment.AGENT_BROWSER_PROFILE, "/tmp/profiles/123");
  assert.equal(environment.AGENT_BROWSER_NAMESPACE, "klein");
  assert.equal(environment.AGENT_BROWSER_HEADED, "1");
  assert.equal(environment.DISPLAY, ":98");
  assert.equal(
    environmentOf(
      createStdioConfig({
        session: "discord-user-456",
        profileDirectory: "/tmp/profiles/456",
        display: ":98",
      }),
    ).AGENT_BROWSER_SESSION,
    "discord-user-456",
  );
});

test("runs headless without a provisioned display", () => {
  const environment = createAgentBrowserEnvironment({
    session: "discord-user-123",
    profileDirectory: "/tmp/profiles/123",
  });

  assert.equal(environment.AGENT_BROWSER_PROFILE, "/tmp/profiles/123");
  assert.equal(environment.AGENT_BROWSER_HEADED, undefined);
  assert.equal(environment.DISPLAY, undefined);

  const configEnvironment = environmentOf(
    createStdioConfig({
      session: "discord-user-123",
      profileDirectory: "/tmp/profiles/123",
    }),
  );
  assert.equal(configEnvironment.AGENT_BROWSER_HEADED, undefined);
  assert.equal(configEnvironment.DISPLAY, undefined);
});

test("gives the worker shell the browser profile and display", () => {
  assert.deepEqual(createAgentBrowserShellEnvironment("/tmp/profiles/123", ":98"), {
    AGENT_BROWSER_PROFILE: "/tmp/profiles/123",
    DISPLAY: ":98",
  });
  assert.deepEqual(createAgentBrowserShellEnvironment("/tmp/profiles/123"), {
    AGENT_BROWSER_PROFILE: "/tmp/profiles/123",
  });
});

test("bounds page output and lets the daemon exit after a pause", () => {
  const environment = environmentOf(
    createStdioConfig({
      session: "discord-user-123",
      profileDirectory: "/tmp/profiles/123",
      display: ":98",
    }),
  );

  assert.ok(Number(environment.AGENT_BROWSER_MAX_OUTPUT) > 0);
  assert.ok(Number(environment.AGENT_BROWSER_IDLE_TIMEOUT_MS) > 0);
  assert.equal(environment.AGENT_BROWSER_CONTENT_BOUNDARIES, "1");
});

test("overrides the config defaults and environment mapping", () => {
  const config = createStdioConfig({
    session: "custom-session",
    profileDirectory: "/tmp/profile",
    display: ":99",
    namespace: "custom",
    serverName: "custom_browser",
    command: "/usr/local/bin/agent-browser",
    args: ["mcp", "--tools", "all"],
    exposure: "direct",
    description: "Custom browser tools.",
    timeoutSeconds: 45,
    maxOutputChars: 4_000,
    idleTimeoutMs: 30_000,
    environment: { EXTRA_FLAG: "1" },
  });

  assert.equal(config.command, "/usr/local/bin/agent-browser");
  assert.deepEqual(config.args, ["mcp", "--tools", "all"]);
  assert.equal(config.exposure, "direct");
  assert.equal(config.description, "Custom browser tools.");
  assert.equal(config.timeout, 45);

  const environment = environmentOf(config);
  assert.equal(environment.AGENT_BROWSER_SESSION, "custom-session");
  assert.equal(environment.AGENT_BROWSER_PROFILE, "/tmp/profile");
  assert.equal(environment.AGENT_BROWSER_NAMESPACE, "custom");
  assert.equal(environment.AGENT_BROWSER_HEADED, "1");
  assert.equal(environment.DISPLAY, ":99");
  assert.equal(environment.AGENT_BROWSER_MAX_OUTPUT, "4000");
  assert.equal(environment.AGENT_BROWSER_IDLE_TIMEOUT_MS, "30000");
  assert.equal(environment.EXTRA_FLAG, "1");
});

test("registers the MCP server through the extension API and prepares the profile", async () => {
  await withTempDirectory(async (directory) => {
    const profileDirectory = join(directory, "browser");
    const registrations: Registration[] = [];
    const extension = createAgentBrowserMcpExtension({
      session: "discord-user-123",
      profileDirectory,
      display: ":98",
    });

    await extension(stubExtensionApi(registrations));

    assert.equal(registrations.length, 1);
    const [registration] = registrations;
    assert.ok(registration);
    assert.equal(registration.name, AGENT_BROWSER_MCP_SERVER_NAME);
    assert.equal(registration.config.exposure, "deferred");
    assert.equal(environmentOf(registration.config).AGENT_BROWSER_PROFILE, profileDirectory);
    assert.ok(statSync(profileDirectory).isDirectory());
  });
});

test("registers a custom server name", async () => {
  await withTempDirectory(async (directory) => {
    const registrations: Registration[] = [];
    const extension = createAgentBrowserMcpExtension({
      session: "discord-user-123",
      profileDirectory: join(directory, "browser"),
      serverName: "custom_browser",
    });

    await extension(stubExtensionApi(registrations));

    assert.equal(registrations.length, 1);
    assert.equal(registrations[0]?.name, "custom_browser");
  });
});

test("leaves profile directory creation to the extension", async () => {
  await withTempDirectory((directory) => {
    const profileDirectory = join(directory, "browser");

    createAgentBrowserMcpConfig({ session: "discord-user-123", profileDirectory });

    assert.equal(existsSync(profileDirectory), false);
  });
});
