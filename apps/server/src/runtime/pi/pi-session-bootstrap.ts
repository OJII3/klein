import type { Api, Model } from "@earendil-works/pi-ai";
import {
  SettingsManager,
  createAgentSession,
  type AgentSession,
  type CreateAgentSessionOptions,
  type DefaultResourceLoader,
  type ModelRuntime,
  type SessionManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { PiRuntimeTrace } from "@klein/pi-runtime-trace";
import type { Logger } from "pino";

import { withOpenCodeSessionHeader } from "./pi-model-runtime";

type ThinkingLevel = NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;

export type PiSessionTraceFields = Readonly<Record<string, string>>;

export interface PiSessionResourceLoaderContext {
  readonly cwd: string;
  readonly agentDir: string;
  readonly settingsManager: SettingsManager;
  readonly trace: PiRuntimeTrace;
}

export interface PiSessionBootstrapOptions {
  readonly cwd: string;
  readonly agentDir: string;
  readonly modelRuntime: ModelRuntime;
  readonly sessionManager: SessionManager;
  readonly model: Model<Api>;
  readonly sessionId: string;
  readonly logger: Logger;
  readonly traceFields: PiSessionTraceFields;
  readonly createResourceLoader: (context: PiSessionResourceLoaderContext) => DefaultResourceLoader;
  readonly configureSettings?: (settingsManager: SettingsManager) => void;
  readonly customTools: readonly ToolDefinition[];
  readonly thinkingLevel?: ThinkingLevel;
  readonly tools?: readonly string[];
  readonly excludeTools?: readonly string[];
  readonly attachTrace?: boolean;
}

export interface PiSessionBootstrapResult {
  readonly session: AgentSession;
  readonly trace: PiRuntimeTrace;
  readonly settingsManager: SettingsManager;
}

/**
 * Security: Sessions can run in a linked user's writable workspace, so project
 * settings are never trusted even though the repository's own are.
 */
export function createPiSettingsManager(cwd: string, agentDir: string): SettingsManager {
  return SettingsManager.create(cwd, agentDir, { projectTrusted: false });
}

export async function bootstrapPiSession(
  options: PiSessionBootstrapOptions,
): Promise<PiSessionBootstrapResult> {
  const settingsManager = createPiSettingsManager(options.cwd, options.agentDir);
  const trace = new PiRuntimeTrace(options.logger.child(options.traceFields), {
    blockedSessionEntryType: "klein-provider-http-400",
    shouldBlockSession: (status) => status === 400,
  });
  const resourceLoader = options.createResourceLoader({
    cwd: options.cwd,
    agentDir: options.agentDir,
    settingsManager,
    trace,
  });
  await resourceLoader.reload();
  options.configureSettings?.(settingsManager);

  const { session } = await createAgentSession({
    cwd: options.cwd,
    agentDir: options.agentDir,
    customTools: [...options.customTools],
    model: withOpenCodeSessionHeader(options.model, options.sessionId),
    modelRuntime: options.modelRuntime,
    resourceLoader,
    sessionManager: options.sessionManager,
    settingsManager,
    thinkingLevel: options.thinkingLevel,
    ...(options.tools !== undefined ? { tools: [...options.tools] } : {}),
    ...(options.excludeTools !== undefined ? { excludeTools: [...options.excludeTools] } : {}),
  });
  if (options.attachTrace !== false) trace.attach(session);
  return { session, trace, settingsManager };
}
