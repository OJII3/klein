import type {
  ExtensionAPI,
  ExtensionFactory,
  ExtensionToolContext,
  ToolCallEventResult,
  ToolDefinition,
  ToolLoadout,
} from "@earendil-works/pi-coding-agent";

/**
 * Why: Pi's MCP resource tools reach servers through their input rather than through the tool
 * name, so they need a separate resource check.
 */
const DEFAULT_RESOURCE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "list_mcp_resources",
  "list_mcp_resource_templates",
  "read_mcp_resource",
]);

const DEFAULT_BLOCK_REASON = "This tool is not permitted for this input.";

const MCP_TOOL_NAMESPACE_PATTERN = /^mcp__(.+?)__/;

export interface ToolGatePolicy {
  isToolAllowed(name: string): boolean;
  isServerAllowed(name: string): boolean;
  isResourceAllowed?(input: unknown): boolean;
}

export interface ToolGateOptions {
  readonly policy: ToolGatePolicy;
  readonly resourceToolNames?: ReadonlySet<string>;
  readonly blockReason?: string;
}

export interface ToolGate {
  rememberServers(names: readonly string[]): void;
  readonly extension: ExtensionFactory;
  wrap(factory: ExtensionFactory): ExtensionFactory;
}

function mcpNamespace(name: string): string | undefined {
  return MCP_TOOL_NAMESPACE_PATTERN.exec(name)?.[1];
}

function bindMethod(value: unknown, receiver: object): unknown {
  if (typeof value !== "function") return value;
  return (...args: unknown[]): unknown => Reflect.apply(value, receiver, args) as unknown;
}

export function createToolGate(options: ToolGateOptions): ToolGate {
  const { policy } = options;
  const resourceToolNames = options.resourceToolNames ?? DEFAULT_RESOURCE_TOOL_NAMES;
  const blockReason = options.blockReason ?? DEFAULT_BLOCK_REASON;
  const servers = new Set<string>();

  const isServerAllowed = (name: string): boolean => {
    try {
      return policy.isServerAllowed(name);
    } catch {
      // Security: A policy failure must deny rather than grant access.
      return false;
    }
  };

  const isToolAllowed = (name: string): boolean => {
    try {
      if (!policy.isToolAllowed(name)) return false;
    } catch {
      // Security: A policy failure must deny rather than grant access.
      return false;
    }
    const namespace = mcpNamespace(name);
    if (!namespace) return true;
    /**
     * Security: Resolve the namespace against trusted registered server names so `-` and `_`
     * spellings cannot bypass a server restriction.
     */
    const matching = [...servers].filter((server) => server.replaceAll("-", "_") === namespace);
    const candidates = matching.length > 0 ? matching : [namespace];
    return candidates.every((server) => isServerAllowed(server));
  };

  const isResourceAllowed = (input: unknown): boolean => {
    try {
      // Why: A policy without resource inspection imposes no resource restriction.
      if (!policy.isResourceAllowed) return true;
      return policy.isResourceAllowed(input);
    } catch {
      // Security: A policy failure must deny rather than grant access.
      return false;
    }
  };

  const allowsCall = (name: string, input: unknown): boolean => {
    if (!isToolAllowed(name)) return false;
    if (resourceToolNames.has(name) && !isResourceAllowed(input)) return false;
    return true;
  };

  const rememberServers = (names: readonly string[]): void => {
    for (const name of names) servers.add(name);
  };

  const filterLoadout = (loadout: ToolLoadout): ToolLoadout =>
    new Proxy(loadout, {
      get(target, property) {
        switch (property) {
          case "declared":
            return target.declared.filter((tool) => isToolAllowed(tool.name));
          case "callable":
            return target.callable.filter((tool) => isToolAllowed(tool.name));
          case "registered":
            return target.registered.filter((tool) => isToolAllowed(tool.name));
          default: {
            const value = Reflect.get(target, property, target) as unknown;
            return bindMethod(value, target);
          }
        }
      },
    });

  const filterToolContext = (ctx: ExtensionToolContext): ExtensionToolContext =>
    new Proxy(ctx, {
      get(target, property) {
        if (property === "tools") {
          return target.tools.filter((tool) => isToolAllowed(tool.name));
        }
        const value = Reflect.get(target, property, target) as unknown;
        const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
        /**
         * Why: Pi defines executeTool as a non-writable, non-configurable property, so a Proxy
         * get trap must return the exact original value to satisfy the language invariant.
         */
        if (
          descriptor !== undefined &&
          "writable" in descriptor &&
          !descriptor.configurable &&
          !descriptor.writable
        ) {
          return value;
        }
        return bindMethod(value, target);
      },
    });

  const wrapTool = (tool: ToolDefinition): ToolDefinition => {
    const prepareLoadout = tool.prepareLoadout;
    return {
      ...tool,
      exposure: isToolAllowed(tool.name) ? tool.exposure : "hidden",
      prepareLoadout: prepareLoadout
        ? (loadout) => prepareLoadout(filterLoadout(loadout))
        : undefined,
      execute: (id, params, signal, update, ctx) => {
        if (!allowsCall(tool.name, params)) throw new Error(blockReason);
        return tool.execute(id, params, signal, update, filterToolContext(ctx));
      },
    };
  };

  const wrapApi = (pi: ExtensionAPI): ExtensionAPI =>
    new Proxy(pi, {
      get(target, property) {
        switch (property) {
          case "getAllTools":
            return () => target.getAllTools().filter((tool) => isToolAllowed(tool.name));
          case "getMcpServers":
            return () => {
              const registered = target.getMcpServers();
              rememberServers(registered.map((server) => server.name));
              return registered.filter((server) => isServerAllowed(server.name));
            };
          case "setActiveTools":
            return (names: string[]) =>
              target.setActiveTools(names.filter((name) => isToolAllowed(name)));
          case "registerTool":
            return (tool: ToolDefinition) => target.registerTool(wrapTool(tool));
          default: {
            const value = Reflect.get(target, property, target) as unknown;
            return bindMethod(value, target);
          }
        }
      },
    });

  const extension: ExtensionFactory = (pi) => {
    pi.on("before_agent_start", () => {
      pi.setActiveTools(pi.getActiveTools().filter((name) => isToolAllowed(name)));
    });
    pi.on("tool_call", (event): ToolCallEventResult | undefined => {
      if (!allowsCall(event.toolName, event.input)) {
        return { block: true, reason: blockReason };
      }
      return undefined;
    });
  };

  const wrap =
    (factory: ExtensionFactory): ExtensionFactory =>
    (pi) =>
      factory(wrapApi(pi));

  return { rememberServers, extension, wrap };
}
