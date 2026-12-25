import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "typebox";
import {
  createEventBus,
  SettingsManager,
  type ExtensionAPI,
  type ExtensionFactory,
  type ExtensionToolContext,
  type RegisteredMcpServer,
  type ToolDefinition,
  type ToolInfo,
  type ToolLoadout,
} from "@earendil-works/pi-coding-agent";

import { createToolGate, type ToolGate, type ToolGatePolicy } from "./tool-gate";

type AgentTool = ExtensionToolContext["tools"][number];
type ToolCallOutcome = Awaited<ReturnType<ExtensionToolContext["executeTool"]>>;

const DEFAULT_REASON = "This tool is not permitted for this input.";

interface StubApiOptions {
  readonly activeTools?: readonly string[];
  readonly allTools?: readonly ToolInfo[];
  readonly mcpServers?: readonly RegisteredMcpServer[];
}

interface StubApi {
  readonly api: ExtensionAPI;
  readonly handlers: ReadonlyMap<string, readonly unknown[]>;
  readonly registeredTools: readonly unknown[];
  readonly setActiveToolsCalls: string[][];
  readonly activeTools: () => readonly string[];
}

function createStubApi(options: StubApiOptions = {}): StubApi {
  const handlers = new Map<string, unknown[]>();
  const registeredTools: unknown[] = [];
  const setActiveToolsCalls: string[][] = [];
  let activeTools = [...(options.activeTools ?? [])];
  const allTools = [...(options.allTools ?? [])];
  const mcpServers = [...(options.mcpServers ?? [])];
  const api: ExtensionAPI = {
    on: (...args: unknown[]) => {
      const [event, handler] = args;
      if (typeof event !== "string" || typeof handler !== "function") return () => undefined;
      const handlersForEvent = handlers.get(event) ?? [];
      handlersForEvent.push(handler);
      handlers.set(event, handlersForEvent);
      return () => undefined;
    },
    registerTool(tool) {
      registeredTools.push(tool);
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
    getActiveTools: () => activeTools,
    getAllTools: () => allTools,
    getSettings: () => SettingsManager.inMemory().getSettings(),
    setActiveTools: (names) => {
      setActiveToolsCalls.push([...names]);
      activeTools = [...names];
    },
    getCommands: () => [],
    setModel: async () => false,
    getThinkingLevel: () => "off",
    setThinkingLevel: () => undefined,
    registerProvider: () => undefined,
    unregisterProvider: () => undefined,
    registerMcpServer: () => undefined,
    unregisterMcpServer: () => undefined,
    getMcpServers: () => mcpServers,
    registerVirtualModel: () => undefined,
    unregisterVirtualModel: () => undefined,
    events: createEventBus(),
  };
  return { api, handlers, registeredTools, setActiveToolsCalls, activeTools: () => activeTools };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isToolDefinition(value: unknown): value is ToolDefinition {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.label === "string" &&
    typeof value.description === "string" &&
    isRecord(value.parameters) &&
    typeof value.execute === "function"
  );
}

function findRegisteredTool(stub: StubApi, name: string): ToolDefinition {
  const tool = stub.registeredTools.find(
    (candidate) => isRecord(candidate) && candidate.name === name,
  );
  if (!isToolDefinition(tool)) throw new Error(`Expected registered tool ${name}`);
  return tool;
}

function isEventHandler(value: unknown): value is (event: unknown) => unknown {
  return typeof value === "function";
}

function invokeHandlers(stub: StubApi, event: string, payload: unknown): unknown[] {
  return (stub.handlers.get(event) ?? []).map((handler) => {
    if (!isEventHandler(handler)) throw new TypeError("Expected an event handler function");
    return handler(payload);
  });
}

async function installExtension(gate: ToolGate, stub: StubApi): Promise<void> {
  await gate.extension(stub.api);
}

async function runWrapped(gate: ToolGate, stub: StubApi, factory: ExtensionFactory): Promise<void> {
  await gate.wrap(factory)(stub.api);
}

function toolCallEvent(toolName: string, input: unknown = {}): unknown {
  return { type: "tool_call", toolCallId: "call-1", toolName, input };
}

function createStubToolInfo(name: string): ToolInfo {
  return {
    name,
    description: `${name} description`,
    parameters: Type.Object({}),
    exposure: "direct",
    sourceInfo: {
      path: `builtin:${name}`,
      source: "builtin",
      scope: "user",
      origin: "top-level",
    },
  };
}

function createStubMcpServer(name: string): RegisteredMcpServer {
  return {
    name,
    config: { command: "test-server" },
    extensionPath: "/test/extension.ts",
  };
}

function createStubTool(overrides: Partial<ToolDefinition> = {}): ToolDefinition {
  const name = overrides.name ?? "stub_tool";
  return {
    name,
    label: overrides.label ?? name,
    description: overrides.description ?? "Stub tool",
    parameters: overrides.parameters ?? Type.Object({}),
    execute:
      overrides.execute ??
      (async () => ({
        content: [],
        details: {},
      })),
    ...overrides,
  };
}

function createStubAgentTool(name: string): AgentTool {
  return {
    name,
    label: name,
    description: `${name} description`,
    parameters: Type.Object({}),
    execute: async () => ({ content: [], details: {} }),
  };
}

class StubLoadout implements ToolLoadout {
  constructor(private readonly tools: readonly AgentTool[]) {}
  get declared(): readonly AgentTool[] {
    return this.tools;
  }
  get callable(): readonly AgentTool[] {
    return this.tools;
  }
  get registered(): readonly AgentTool[] {
    return this.tools;
  }
  getExposure(): "direct" {
    return "direct";
  }
  getNamespace(): undefined {
    return undefined;
  }
  getPromptGuidelines(): readonly string[] {
    return [];
  }
}

function isStubToolContext(value: unknown): value is ExtensionToolContext {
  return (
    typeof value === "object" &&
    value !== null &&
    "tools" in value &&
    Array.isArray(value.tools) &&
    "cwd" in value &&
    typeof value.cwd === "string" &&
    "executeTool" in value &&
    typeof value.executeTool === "function"
  );
}

function createStubToolContext(tools: readonly AgentTool[]): ExtensionToolContext {
  const context: unknown = {
    tools,
    cwd: "/tmp",
  };
  Object.defineProperty(context, "executeTool", {
    value: async (_name: string, _args: unknown): Promise<ToolCallOutcome> => {
      throw new Error("executeTool is not used in this test");
    },
    writable: false,
    configurable: false,
  });
  if (!isStubToolContext(context)) throw new Error("Failed to create stub tool context");
  return context;
}

interface PolicyOptions {
  readonly allowedTools?: ReadonlySet<string>;
  readonly allowedServers?: ReadonlySet<string>;
  readonly isResourceAllowed?: (input: unknown) => boolean;
}

function createPolicy(options: PolicyOptions = {}): ToolGatePolicy {
  const allowedTools = options.allowedTools;
  const allowedServers = options.allowedServers;
  return {
    isToolAllowed: (name) => allowedTools === undefined || allowedTools.has(name),
    isServerAllowed: (name) => allowedServers === undefined || allowedServers.has(name),
    ...(options.isResourceAllowed ? { isResourceAllowed: options.isResourceAllowed } : {}),
  };
}

test("blocks denied tool calls with the configured reason", async () => {
  const gate = createToolGate({
    policy: createPolicy({ allowedTools: new Set(["allowed_tool"]) }),
    blockReason: "Denied by test policy.",
  });
  const stub = createStubApi();
  await installExtension(gate, stub);

  assert.deepEqual(invokeHandlers(stub, "tool_call", toolCallEvent("allowed_tool")), [undefined]);
  assert.deepEqual(invokeHandlers(stub, "tool_call", toolCallEvent("blocked_tool")), [
    { block: true, reason: "Denied by test policy." },
  ]);
});

test("filters active tools before an agent starts", async () => {
  const gate = createToolGate({
    policy: createPolicy({ allowedTools: new Set(["allowed_tool"]) }),
  });
  const stub = createStubApi({ activeTools: ["allowed_tool", "blocked_tool"] });
  await installExtension(gate, stub);

  invokeHandlers(stub, "before_agent_start", { type: "before_agent_start" });

  assert.deepEqual(stub.activeTools(), ["allowed_tool"]);
  assert.deepEqual(stub.setActiveToolsCalls, [["allowed_tool"]]);
});

test("wraps getAllTools and getMcpServers to hide denied tools and servers", async () => {
  const gate = createToolGate({
    policy: createPolicy({
      allowedTools: new Set(["allowed_tool"]),
      allowedServers: new Set(["docs"]),
    }),
  });
  const stub = createStubApi({
    allTools: [createStubToolInfo("allowed_tool"), createStubToolInfo("blocked_tool")],
    mcpServers: [createStubMcpServer("docs"), createStubMcpServer("obsidian")],
  });
  let toolNames: string[] = [];
  let serverNames: string[] = [];
  await runWrapped(gate, stub, (api) => {
    toolNames = api.getAllTools().map((tool) => tool.name);
    serverNames = api.getMcpServers().map((server) => server.name);
  });

  assert.deepEqual(toolNames, ["allowed_tool"]);
  assert.deepEqual(serverNames, ["docs"]);
});

test("wraps setActiveTools to drop denied names", async () => {
  const gate = createToolGate({
    policy: createPolicy({ allowedTools: new Set(["allowed_tool"]) }),
  });
  const stub = createStubApi();
  await runWrapped(gate, stub, (api) => {
    api.setActiveTools(["allowed_tool", "blocked_tool"]);
  });

  assert.deepEqual(stub.activeTools(), ["allowed_tool"]);
});

test("wraps registered tools to hide denied exposure and block execution", async () => {
  const gate = createToolGate({
    policy: createPolicy({ allowedTools: new Set(["allowed_tool"]) }),
    blockReason: "Denied by test policy.",
  });
  const stub = createStubApi();
  let allowedCalls = 0;
  let blockedCalls = 0;
  await runWrapped(gate, stub, (api) => {
    api.registerTool(
      createStubTool({
        name: "allowed_tool",
        execute: async () => {
          allowedCalls += 1;
          return { content: [], details: {} };
        },
      }),
    );
    api.registerTool(
      createStubTool({
        name: "blocked_tool",
        exposure: "direct",
        execute: async () => {
          blockedCalls += 1;
          return { content: [], details: {} };
        },
      }),
    );
  });

  const allowed = findRegisteredTool(stub, "allowed_tool");
  const blocked = findRegisteredTool(stub, "blocked_tool");
  assert.equal(allowed.exposure, undefined);
  assert.equal(blocked.exposure, "hidden");

  const context = createStubToolContext([]);
  await allowed.execute("call-1", {}, undefined, undefined, context);
  assert.throws(
    () => blocked.execute("call-2", {}, undefined, undefined, context),
    /Denied by test policy\./,
  );
  assert.equal(allowedCalls, 1);
  assert.equal(blockedCalls, 0);
});

test("filters ctx.tools and preserves other context properties", async () => {
  const gate = createToolGate({
    policy: createPolicy({ allowedTools: new Set(["allowed_tool", "ctx_tool"]) }),
  });
  const stub = createStubApi();
  let seenTools: string[] = [];
  let seenCwd: string | undefined;
  let seenExecuteTool: unknown;
  await runWrapped(gate, stub, (api) => {
    api.registerTool(
      createStubTool({
        name: "allowed_tool",
        execute: async (_id, _params, _signal, _update, ctx) => {
          seenTools = ctx.tools.map((tool) => tool.name);
          seenCwd = ctx.cwd;
          seenExecuteTool = Reflect.get(ctx, "executeTool");
          return { content: [], details: {} };
        },
      }),
    );
  });
  const tool = findRegisteredTool(stub, "allowed_tool");
  const context = createStubToolContext([
    createStubAgentTool("ctx_tool"),
    createStubAgentTool("blocked_ctx_tool"),
  ]);
  await tool.execute("call-1", {}, undefined, undefined, context);

  assert.deepEqual(seenTools, ["ctx_tool"]);
  assert.equal(seenCwd, "/tmp");
  assert.equal(typeof seenExecuteTool, "function");
});

test("filters prepareLoadout inputs while preserving loadout methods", async () => {
  const gate = createToolGate({
    policy: createPolicy({ allowedTools: new Set(["allowed_tool"]) }),
  });
  const stub = createStubApi();
  let seen:
    | {
        readonly declared: string[];
        readonly callable: string[];
        readonly registered: string[];
        readonly exposure: string;
        readonly guidelines: readonly string[];
      }
    | undefined;
  await runWrapped(gate, stub, (api) => {
    api.registerTool(
      createStubTool({
        name: "allowed_tool",
        prepareLoadout: (loadout) => {
          seen = {
            declared: loadout.declared.map((tool) => tool.name),
            callable: loadout.callable.map((tool) => tool.name),
            registered: loadout.registered.map((tool) => tool.name),
            exposure: loadout.getExposure("allowed_tool"),
            guidelines: loadout.getPromptGuidelines("allowed_tool"),
          };
          return { hiddenDeclarations: ["allowed_tool"] };
        },
      }),
    );
  });
  const tool = findRegisteredTool(stub, "allowed_tool");
  const loadout = new StubLoadout([
    createStubAgentTool("allowed_tool"),
    createStubAgentTool("blocked_tool"),
  ]);
  const changes = tool.prepareLoadout?.(loadout);

  assert.deepEqual(changes, { hiddenDeclarations: ["allowed_tool"] });
  assert.deepEqual(seen, {
    declared: ["allowed_tool"],
    callable: ["allowed_tool"],
    registered: ["allowed_tool"],
    exposure: "direct",
    guidelines: [],
  });
});

test("resolves MCP server names across - and _ collisions", async () => {
  const gate = createToolGate({
    policy: createPolicy({ allowedServers: new Set(["private-vault"]) }),
  });
  const stub = createStubApi();
  await installExtension(gate, stub);

  gate.rememberServers(["private-vault"]);
  assert.deepEqual(
    invokeHandlers(stub, "tool_call", toolCallEvent("mcp__private_vault__read_note")),
    [undefined],
  );

  gate.rememberServers(["private_vault"]);
  assert.deepEqual(
    invokeHandlers(stub, "tool_call", toolCallEvent("mcp__private_vault__read_note")),
    [{ block: true, reason: DEFAULT_REASON }],
  );
});

test("wrapped getMcpServers remembers every registered server before filtering", async () => {
  const gate = createToolGate({
    policy: createPolicy({ allowedServers: new Set(["private_vault"]) }),
  });
  const stub = createStubApi({
    mcpServers: [createStubMcpServer("private-vault"), createStubMcpServer("private_vault")],
  });
  await installExtension(gate, stub);

  assert.deepEqual(
    invokeHandlers(stub, "tool_call", toolCallEvent("mcp__private_vault__read_note")),
    [undefined],
  );
  let visible: string[] = [];
  await runWrapped(gate, stub, (api) => {
    visible = api.getMcpServers().map((server) => server.name);
  });

  assert.deepEqual(visible, ["private_vault"]);
  assert.deepEqual(
    invokeHandlers(stub, "tool_call", toolCallEvent("mcp__private_vault__read_note")),
    [{ block: true, reason: DEFAULT_REASON }],
  );
});

test("checks resource inputs for Pi's MCP resource tools by default", async () => {
  const gate = createToolGate({
    policy: createPolicy({
      isResourceAllowed: (input) =>
        typeof input !== "object" ||
        input === null ||
        !("server" in input) ||
        input.server !== "blocked",
    }),
  });
  const stub = createStubApi();
  await installExtension(gate, stub);

  assert.deepEqual(
    invokeHandlers(stub, "tool_call", toolCallEvent("read_mcp_resource", { server: "docs" })),
    [undefined],
  );
  assert.deepEqual(
    invokeHandlers(stub, "tool_call", toolCallEvent("read_mcp_resource", { server: "blocked" })),
    [{ block: true, reason: DEFAULT_REASON }],
  );
});

test("fails closed when policy methods throw", async () => {
  const gate = createToolGate({
    policy: {
      isToolAllowed: () => {
        throw new Error("tool policy failed");
      },
      isServerAllowed: () => {
        throw new Error("server policy failed");
      },
      isResourceAllowed: () => {
        throw new Error("resource policy failed");
      },
    },
  });
  const stub = createStubApi({
    activeTools: ["allowed_tool"],
    allTools: [createStubToolInfo("allowed_tool")],
    mcpServers: [createStubMcpServer("docs")],
  });
  await installExtension(gate, stub);
  let seen: string[] | undefined;
  await runWrapped(gate, stub, (api) => {
    assert.deepEqual(api.getAllTools(), []);
    assert.deepEqual(api.getMcpServers(), []);
    api.setActiveTools(["allowed_tool"]);
    api.registerTool(
      createStubTool({
        name: "allowed_tool",
        prepareLoadout: (loadout) => {
          seen = loadout.declared.map((tool) => tool.name);
          return undefined;
        },
      }),
    );
  });

  assert.deepEqual(stub.activeTools(), []);
  const tool = findRegisteredTool(stub, "allowed_tool");
  assert.equal(tool.exposure, "hidden");
  const context = createStubToolContext([createStubAgentTool("allowed_tool")]);
  assert.throws(
    () => tool.execute("call-1", {}, undefined, undefined, context),
    /This tool is not permitted for this input\./,
  );
  assert.deepEqual(invokeHandlers(stub, "before_agent_start", { type: "before_agent_start" }), [
    undefined,
  ]);
  assert.deepEqual(stub.activeTools(), []);
  assert.deepEqual(invokeHandlers(stub, "tool_call", toolCallEvent("allowed_tool")), [
    { block: true, reason: DEFAULT_REASON },
  ]);

  const loadout = new StubLoadout([createStubAgentTool("allowed_tool")]);
  tool.prepareLoadout?.(loadout);
  assert.deepEqual(seen, []);
});

test("fails closed when the resource policy throws", async () => {
  const gate = createToolGate({
    policy: {
      isToolAllowed: () => true,
      isServerAllowed: () => true,
      isResourceAllowed: () => {
        throw new Error("resource policy failed");
      },
    },
  });
  const stub = createStubApi();
  await installExtension(gate, stub);
  await runWrapped(gate, stub, (api) => {
    api.registerTool(createStubTool({ name: "read_mcp_resource" }));
  });

  assert.deepEqual(
    invokeHandlers(stub, "tool_call", toolCallEvent("read_mcp_resource", { server: "docs" })),
    [{ block: true, reason: DEFAULT_REASON }],
  );
  const tool = findRegisteredTool(stub, "read_mcp_resource");
  assert.throws(
    () =>
      tool.execute("call-1", { server: "docs" }, undefined, undefined, createStubToolContext([])),
    /This tool is not permitted for this input\./,
  );
});

test("filters ctx.tools closed when the policy throws for a candidate", async () => {
  const gate = createToolGate({
    policy: {
      isToolAllowed: (name) => {
        if (name === "explodes") throw new Error("tool policy failed");
        return true;
      },
      isServerAllowed: () => true,
    },
  });
  const stub = createStubApi();
  let seen: string[] | undefined;
  await runWrapped(gate, stub, (api) => {
    api.registerTool(
      createStubTool({
        name: "allowed_tool",
        execute: async (_id, _params, _signal, _update, ctx) => {
          seen = ctx.tools.map((tool) => tool.name);
          return { content: [], details: {} };
        },
      }),
    );
  });
  const tool = findRegisteredTool(stub, "allowed_tool");
  await tool.execute(
    "call-1",
    {},
    undefined,
    undefined,
    createStubToolContext([createStubAgentTool("allowed_tool"), createStubAgentTool("explodes")]),
  );

  assert.deepEqual(seen, ["allowed_tool"]);
});
