import { resolve } from "node:path";

import type {
  Api,
  AssistantMessage,
  Context,
  Model,
  SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import {
  SessionManager,
  type AgentSession,
  type CreateAgentSessionOptions,
  type ExtensionFactory,
  type ModelRuntime,
} from "@earendil-works/pi-coding-agent";
import type { Logger } from "pino";

import { assertSilentToolsAllowed, assertSurfaceToolsAllowed } from "@agents/core/agent-role";
import { withOpenCodeSessionHeader } from "./pi-model-runtime";
import { readLastAssistantText } from "./pi-assistant-text";
import { createDefaultPiResourceLoader } from "./pi-resource-loader";
import { bootstrapPiSession } from "./pi-session-bootstrap";
import type { PiTool } from "./pi-tool";

type ThinkingLevel = NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;

export type CompleteSimple = (
  model: Model<Api>,
  context: Context,
  options?: SimpleStreamOptions,
) => Promise<AssistantMessage>;

export interface PiStandaloneSessionRunnerOptions {
  readonly agentDir: string;
  readonly logger: Logger;
  readonly modelRuntime: ModelRuntime;
}

export interface PiSessionOptions {
  readonly cwd: string;
  readonly model: Model<Api>;
  readonly sessionId: string;
  readonly systemPrompt?: string;
  readonly appendSystemPrompt?: string;
  readonly thinkingLevel?: ThinkingLevel;
  readonly toolNames: readonly string[];
  readonly tools: readonly PiTool[];
  readonly extensions?: readonly ExtensionFactory[];
  readonly sessionDir?: string;
  readonly sessionFile?: string;
  readonly projectContext?: boolean;
  readonly sessionName?: string;
  readonly skillPaths?: readonly string[];
  readonly excludedSkillNames?: ReadonlySet<string>;
}

export interface PiSessionPromptOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface PiSession {
  readonly sessionFile?: string;
  prompt(text: string, options?: PiSessionPromptOptions): Promise<string | undefined>;
  dispose(): void;
}

/**
 * Why: Runs standalone agents against Pi. A standalone agent belongs to no
 * conversation: it never writes to a conversation surface, and its result
 * returns to the caller. One-shot completions keep the caller's prompt and
 * parsing; agent sessions get a persisted session file under
 * `sessions/standalone/` with only the tools the caller passes in.
 */
export class PiStandaloneSessionRunner {
  constructor(private readonly options: PiStandaloneSessionRunnerOptions) {}

  createCompleter(sessionId: string): CompleteSimple {
    return (model, context, options) => this.complete(model, context, options, sessionId);
  }

  async createSession(options: PiSessionOptions): Promise<PiSession> {
    const role = { kind: "standalone" } as const;
    assertSurfaceToolsAllowed(role, options.tools);
    assertSilentToolsAllowed(role, options.tools);

    const sessionDir =
      options.sessionDir ?? standaloneSessionDir(this.options.agentDir, options.sessionId);
    const sessionManager = options.sessionFile
      ? SessionManager.open(options.sessionFile, sessionDir, options.cwd)
      : SessionManager.create(
          options.cwd,
          sessionDir,
          /*
           * Why: standalone callers use display keys such as "shared-memory-x:guild-a" that pi
           * rejects as session ids, and they relied on a generated file id. Only the coding
           * backend passes a sessionDir and needs the persisted id to match what it resumes by.
           */
          options.sessionDir ? { id: options.sessionId } : undefined,
        );
    if (options.sessionName) sessionManager.appendSessionInfo(options.sessionName);

    const { session, trace } = await bootstrapPiSession({
      cwd: options.cwd,
      agentDir: this.options.agentDir,
      modelRuntime: this.options.modelRuntime,
      sessionManager,
      model: options.model,
      sessionId: options.sessionId,
      logger: this.options.logger,
      traceFields: {
        component: "pi-session",
        role: "standalone",
        sessionId: options.sessionId,
      },
      createResourceLoader: ({ settingsManager }) =>
        createDefaultPiResourceLoader({
          cwd: options.cwd,
          agentDir: this.options.agentDir,
          settingsManager,
          extensionFactories: [...(options.extensions ?? [])],
          additionalSkillPaths: [...(options.skillPaths ?? [])],
          excludedSkillNames: options.excludedSkillNames,
          systemPrompt: options.systemPrompt,
          appendSystemPrompt: options.appendSystemPrompt,
          noContextFiles: options.projectContext !== true,
        }),
      customTools: [...options.tools],
      thinkingLevel: options.thinkingLevel,
      tools: options.toolNames,
    });

    return {
      sessionFile: sessionManager.getSessionFile(),
      prompt: (text, promptOptions) => promptSession(session, text, promptOptions),
      dispose: () => {
        trace.dispose();
        session.dispose();
      },
    };
  }

  private async complete(
    model: Model<Api>,
    context: Context,
    options: SimpleStreamOptions | undefined,
    sessionId: string,
  ): Promise<AssistantMessage> {
    return this.options.modelRuntime.completeSimple(
      withOpenCodeSessionHeader(model, sessionId),
      context,
      { ...options, sessionId },
    );
  }
}

export function standaloneSessionDir(agentDir: string, sessionId: string): string {
  return resolve(agentDir, "sessions", "standalone", encodeURIComponent(sessionId));
}

async function promptSession(
  session: AgentSession,
  text: string,
  options: PiSessionPromptOptions = {},
): Promise<string | undefined> {
  if (options.signal?.aborted) throw new Error("Agent session was aborted");

  let timedOut = false;
  const abort = (): void => {
    void session.abort();
  };
  const handleAbort = (): void => abort();
  options.signal?.addEventListener("abort", handleAbort, { once: true });
  const timeout =
    options.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          abort();
        }, options.timeoutMs);

  try {
    await session.prompt(text, { expandPromptTemplates: false });
    if (options.signal?.aborted) throw new Error("Agent session was aborted");
    if (timedOut) {
      throw new Error(`Agent session timed out after ${options.timeoutMs} ms`);
    }
    return readLastAssistantText(session);
  } finally {
    if (timeout) clearTimeout(timeout);
    options.signal?.removeEventListener("abort", handleAbort);
  }
}
