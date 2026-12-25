import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import {
  createEventBus,
  SettingsManager,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";

import { createWorkerBashExtension } from "./extension";
import { createSandboxEnvironment, ensureSandboxEnvironment } from "./testing/sandbox-environment";
import { createTempDir } from "./testing/temp-dir";

function createStubExtensionApi(registered: unknown[]): ExtensionAPI {
  return {
    on: () => () => undefined,
    registerTool(tool) {
      registered.push(tool);
    },
    registerCommand: () => undefined,
    registerPendingNamespace: () => undefined,
    getPendingNamespaces: () => [],
    registerShortcut: () => undefined,
    registerFlag: () => undefined,
    getFlag: () => undefined,
    registerMessageRenderer: () => undefined,
    registerMarkdownTransformer: () => undefined,
    registerEntryRenderer: () => undefined,
    registerToolRenderer: () => undefined,
    sendMessage: () => undefined,
    sendUserMessage: () => undefined,
    appendEntry: () => undefined,
    appendUsage: () => undefined,
    setSessionName: () => undefined,
    getSessionName: () => undefined,
    setLabel: () => undefined,
    exec: async () => ({ stdout: "", stderr: "", code: 0, killed: false, truncated: false }),
    getActiveTools: () => [],
    getAllTools: () => [],
    getSettings: () => SettingsManager.inMemory().getSettings(),
    setActiveTools: () => undefined,
    getCommands: () => [],
    setModel: async () => false,
    getThinkingLevel: () => "off",
    setThinkingLevel: () => undefined,
    registerProvider: () => undefined,
    unregisterProvider: () => undefined,
    registerMcpServer: () => undefined,
    unregisterMcpServer: () => undefined,
    getMcpServers: () => [],
    registerVirtualModel: () => undefined,
    unregisterVirtualModel: () => undefined,
    events: createEventBus(),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface ExecutableBashTool {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly parameters: unknown;
  execute(
    toolCallId: string,
    params: { readonly command: string; readonly timeout?: number },
    signal?: AbortSignal,
    onUpdate?: unknown,
  ): Promise<{ readonly content: readonly { readonly type: string; readonly text?: string }[] }>;
}

function isExecutableBashTool(value: unknown): value is ExecutableBashTool {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.label === "string" &&
    typeof value.description === "string" &&
    value.parameters !== undefined &&
    typeof value.execute === "function"
  );
}

function getRegisteredBashTool(registered: readonly unknown[]): ExecutableBashTool {
  assert.equal(registered.length, 1);
  const tool = registered[0];
  if (!isExecutableBashTool(tool)) {
    throw new Error("Expected the extension to register a bash tool");
  }
  return tool;
}

test("registers a bash tool backed by the sandbox", async () => {
  await using temp = await createTempDir("klein-worker-bash-extension-");
  const environment = ensureSandboxEnvironment(createSandboxEnvironment(temp.path, "123"));
  const hostBin = resolve(temp.path, "host-bin");
  const marker = resolve(temp.path, "sandbox-ran");
  await mkdir(hostBin, { recursive: true });
  await writeFile(resolve(hostBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await writeFile(
    resolve(hostBin, "pasta"),
    `#!/bin/sh\nprintf ran > '${marker.replaceAll("'", "'\\''")}'\n`,
    { mode: 0o755 },
  );
  const registered: unknown[] = [];
  await createWorkerBashExtension(
    { kind: "sandbox", environment },
    { hostEnvironment: { PATH: hostBin } },
  )(createStubExtensionApi(registered));

  const tool = getRegisteredBashTool(registered);
  assert.equal(tool.name, "bash");
  assert.equal(tool.label, "bash");
  assert.match(tool.description, /Execute a bash command/u);
  assert.equal(typeof tool.execute, "function");
  const parameters: unknown = tool.parameters;
  assert.ok(isRecord(parameters));
  assert.equal(parameters.type, "object");
  assert.ok(isRecord(parameters.properties));
  assert.ok("command" in parameters.properties);
  assert.ok("timeout" in parameters.properties);

  await tool.execute("call", { command: "echo ok" }, undefined, undefined);
  assert.equal(await readFile(marker, "utf8"), "ran");
});

test("registers a bash tool backed by the host shell", async () => {
  await using temp = await createTempDir("klein-worker-bash-extension-host-");
  const registered: unknown[] = [];
  await createWorkerBashExtension(
    { kind: "host", homeDirectory: temp.path },
    {
      hostEnvironment: {
        PATH: process.env.PATH,
        LANG: "ja_JP.UTF-8",
        DISCORD_BOT_TOKEN: "secret",
      },
    },
  )(createStubExtensionApi(registered));

  const tool = getRegisteredBashTool(registered);
  assert.equal(tool.name, "bash");
  const result = await tool.execute(
    "call",
    { command: 'printf "%s|%s" "$LANG" "${DISCORD_BOT_TOKEN-missing}"' },
    undefined,
    undefined,
  );
  const text = result.content.find((block) => block.type === "text");
  assert.equal(text?.type === "text" ? text.text : undefined, "ja_JP.UTF-8|missing");
});

test("forwards configured environment allowlists to the host shell", async () => {
  await using temp = await createTempDir("klein-worker-bash-extension-allowlist-");
  const registered: unknown[] = [];
  await createWorkerBashExtension(
    { kind: "host", homeDirectory: temp.path },
    {
      hostEnvironment: {
        PATH: process.env.PATH,
        CUSTOM_VALUE: "custom",
        PI_SESSION_ID: "session-1",
        DISCORD_BOT_TOKEN: "secret",
      },
      hostEnvironmentVariables: ["CUSTOM_VALUE"],
      piSessionEnvironmentVariables: ["PI_SESSION_ID"],
    },
  )(createStubExtensionApi(registered));

  const tool = getRegisteredBashTool(registered);
  const result = await tool.execute(
    "call",
    {
      command:
        'printf "%s|%s|%s" "$CUSTOM_VALUE" "${DISCORD_BOT_TOKEN-missing}" "${PI_SESSION_ID-missing}"',
    },
    undefined,
    undefined,
  );
  const text = result.content.find((block) => block.type === "text");
  assert.equal(text?.type === "text" ? text.text : undefined, "custom|missing|session-1");
});

test("forwards secret environment entries to the host shell", async () => {
  await using temp = await createTempDir("klein-worker-bash-extension-secret-");
  const registered: unknown[] = [];
  await createWorkerBashExtension(
    { kind: "host", homeDirectory: temp.path },
    {
      hostEnvironment: { PATH: process.env.PATH },
      secretEnvironment: { KLEIN_SECRET_TEST_TOKEN: "secret-value" },
    },
  )(createStubExtensionApi(registered));

  const tool = getRegisteredBashTool(registered);
  const result = await tool.execute(
    "call",
    { command: 'printf "%s" "$KLEIN_SECRET_TEST_TOKEN"' },
    undefined,
    undefined,
  );
  const text = result.content.find((block) => block.type === "text");
  assert.equal(text?.type === "text" ? text.text : undefined, "secret-value");
});
