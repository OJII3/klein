import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { createToolGate, type ToolGate, type ToolGatePolicy } from "@klein/pi-tool-gate";
import { isRecord } from "@shared/kernel/type-guards";

export type ToolSessionAccess = "public" | "user" | "owner";

export type ToolAccess = "allow" | "deny" | "user" | "owner";

export interface ToolPermissions {
  readonly tools?: {
    readonly default?: ToolAccess;
    readonly overrides?: Readonly<Record<string, ToolAccess>>;
  };
  readonly mcp?: {
    readonly default?: ToolAccess;
    readonly servers?: Readonly<Record<string, ToolAccess>>;
  };
}

/** Security: Session permissions are trusted application metadata, never model arguments. */
export class ToolAuthorization {
  private readonly servers = new Set<string>();
  private readonly gate: ToolGate;
  readonly extension: ExtensionFactory;
  constructor(
    readonly sessionAccess: ToolSessionAccess,
    private readonly permissions: ToolPermissions = {},
    private readonly alwaysAllowedTools: ReadonlySet<string> = new Set(),
    private readonly builtinServerAccess: Readonly<Record<string, ToolAccess>> = {},
  ) {
    const policy: ToolGatePolicy = {
      isToolAllowed: (name) => this.allowsTool(name),
      isServerAllowed: (name) => this.allowsServer(name),
      isResourceAllowed: (input) => this.allowsResource(input),
    };
    this.gate = createToolGate({ policy });
    this.extension = this.gate.extension;
  }
  rememberServers(names: readonly string[]): void {
    for (const name of names) this.servers.add(name);
    this.gate.rememberServers(names);
  }
  allowsResource(input: unknown): boolean {
    if (isRecord(input) && typeof input.server === "string") {
      return this.allowsServer(input.server);
    }
    return true;
  }
  allowsServer(name: string): boolean {
    return this.allows(
      this.permissions.mcp?.servers?.[name] ??
        this.builtinServerAccess[name] ??
        this.permissions.mcp?.default ??
        "owner",
    );
  }
  allowsTool(name: string): boolean {
    if (this.alwaysAllowedTools.has(name)) return true;
    const server = /^mcp__(.+?)__/.exec(name)?.[1];
    if (server) {
      const matching = [...this.servers].filter(
        (serverName) => serverName.replaceAll("-", "_") === server,
      );
      if (
        !(matching.length ? matching : [server]).every((serverName) =>
          this.allowsServer(serverName),
        )
      )
        return false;
    }
    return this.allows(
      this.permissions.tools?.overrides?.[name] ?? this.permissions.tools?.default ?? "allow",
    );
  }
  private allows(access: ToolAccess): boolean {
    if (access === "allow") return true;
    if (access === "deny") return false;
    if (access === "user") return this.sessionAccess !== "public";
    return this.sessionAccess === "owner";
  }
  wrap(factory: ExtensionFactory): ExtensionFactory {
    return (pi) => this.gate.wrap(factory)(this.recordServers(pi));
  }
  private recordServers(pi: ExtensionAPI): ExtensionAPI {
    return new Proxy(pi, {
      get: (target, property) => {
        if (property === "getMcpServers") {
          return () => {
            const servers = target.getMcpServers();
            this.rememberServers(servers.map((server) => server.name));
            return servers;
          };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function"
          ? (...args: unknown[]): unknown => Reflect.apply(value, target, args) as unknown
          : value;
      },
    });
  }
}
