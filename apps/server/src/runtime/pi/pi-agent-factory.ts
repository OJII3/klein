import type { Logger } from "pino";

import type {
  AgentSession,
  CreateAgentSessionOptions,
  ExtensionFactory,
  ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { Api, Model } from "@earendil-works/pi-ai";

import type { AgentDefinition } from "@agents/core/agent-definition";
import type {
  AgentCreationOptions,
  AgentFactory,
  AgentToolContext,
  AgentToolsFactory,
} from "@agents/core/agent-factory";
import type { AgentRuntime } from "@agents/core/agent-runtime";
import {
  assertSilentToolsAllowed,
  assertSurfaceToolsAllowed,
  resolveAgentPolicy,
} from "@agents/core/agent-role";
import type { SurfaceTextRewritePrefilter } from "@agents/core/surface-text-rewrite-prefilter";
import {
  renderWorkerSecretsSection,
  renderWorkerDelegationSection,
} from "@agents/core/worker-agent";
import { sharedBrowserDisplayManager, type BrowserDisplay } from "@runtime/browser/display";
import { setPiCodingAgentDir } from "../pi-coding-agent-dir";
import { parseAccessScope, resolveAccessScopeUserId } from "@shared/kernel/access";
import { parseDiscordChannelId } from "@shared/kernel/discord-channel-session-key";
import { ensureUserEnvironment, resolveUserEnvironment } from "@shared/io/user-environment";
import type { WatchToolCatalog } from "@modules/scheduling/ports/watch-tool";
import {
  AGENT_BROWSER_MCP_SERVER_NAME,
  createAgentBrowserMcpExtension,
  createAgentBrowserShellEnvironment,
} from "@klein/pi-agent-browser-mcp";
import {
  agentBrowserSessionName,
  enablesAgentBrowser,
  migrateLegacyAgentBrowserProfile,
} from "./agent-browser-mcp";
import { renderWatchToolSection } from "./watch-tool-section";
import { PiImageAnalyzer } from "./pi-image-analyzer";
import {
  resolveConfiguredImageModel,
  resolveConfiguredModel,
  withOpenCodeSessionHeader,
} from "./pi-model-runtime";
import { PiPlamoSurfaceTextRewriter } from "./pi-plamo-surface-text-rewriter";
import { bootstrapPiSession } from "./pi-session-bootstrap";
import {
  DEFAULT_SURFACE_TEXT_REWRITE_CONTEXT_ONLY_TIMEOUT_MS,
  DEFAULT_SURFACE_TEXT_REWRITE_TIMEOUT_MS,
  PiSurfaceTextRewriter,
} from "./pi-surface-text-rewriter";
import type { PiTool } from "./pi-tool";
import { excludedSkillNamesFor } from "./skill-availability";
import type { SurfaceTextRewriteMode } from "./surface-text-rewrite-extension";
import { ToolAuthorization, type ToolPermissions } from "./tool-permissions";
import {
  createWorkerShellBashExtension,
  hostHomeDirectory,
  resolveWorkerShell,
  workerShellCwd,
} from "./worker-shell";
import type { EvalFeedbackObserver } from "./session-eval-store";
import { createInheritedPiSessionManager, createPiSessionManager } from "./pi-session-manager";
import { DEFAULT_SKILLS_DIRECTORIES, createResourceLoader } from "./pi-resource-loader";
import {
  filterAuthorizedTools,
  isInitialActiveCustomTool,
  withWatchToolDeclarations,
} from "./pi-tool-authorization";
import { PiAgentRuntime, type PiTurnState } from "./pi-runtime-session";
import type { SessionMode } from "@shared/contracts/session-mode";

const HANDOFF_CUSTOM_MESSAGE_TYPE = "klein-context-handoff";

const DEFAULT_EXTENSION_TOOL_NAMES = [
  "codemode",
  "web_search",
  "fetch_content",
  "tool_search",
] as const;

/**
 * Why: Long-lived workers can idle for hours or days, and their sessions must compact before a
 * cold resume re-sends hundreds of thousands of tokens. Capping the worker model's context
 * window makes Pi's background and auto-compaction thresholds trigger at a bounded size even
 * when the configured model declares a much larger window; Pi also clamps output limits and
 * overflow detection to the same effective window.
 */
export const WORKER_CONTEXT_WINDOW_TOKENS = 131_072;

export interface PiAgentFactoryOptions {
  readonly agentDir: string;
  readonly characterName: string;
  readonly permissions?: ToolPermissions;
  readonly skillsDirectories?: readonly string[];
  readonly modelRuntime: ModelRuntime;
  readonly sessionMode: SessionMode;
  readonly llm: {
    readonly provider: string;
    readonly model: string;
    readonly thinkingLevel?: NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;
    readonly contextWindowRatio?: number;
    readonly compaction?: {
      readonly backgroundTokens?: number;
    };
    readonly image?: {
      readonly provider: string;
      readonly model: string;
      readonly thinkingLevel?: NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;
    };
  };
  readonly workerLlm?: {
    readonly provider: string;
    readonly model: string;
    readonly thinkingLevel?: NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;
  };
  readonly surfaceTextRewrite?: {
    readonly provider: string;
    readonly model: string;
    readonly thinkingLevel?: NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;
    readonly mode?: SurfaceTextRewriteMode;
    readonly format?: "json" | "plamo-rewrite";
    readonly prefilter?: SurfaceTextRewritePrefilter;
    readonly timeoutMs?: number;
  };
  readonly logger: Logger;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly watchToolCatalog?: WatchToolCatalog;
  readonly resolveBrowserDisplay?: () => Promise<BrowserDisplay>;
  readonly extraExtensions?: readonly ExtensionFactory[];
  readonly evalFeedbackObserver?: Pick<EvalFeedbackObserver, "createExtension">;
  readonly onSessionCreated?: (
    session: AgentSession,
    context: AgentCreationOptions,
  ) => (() => void) | void;
}

export function withContextWindowRatio(model: Model<Api>, ratio?: number): Model<Api> {
  if (ratio === undefined || ratio === 1) return model;

  return {
    ...model,
    contextWindow: Math.max(1, Math.floor(model.contextWindow * ratio)),
  };
}

function withContextWindowCap(model: Model<Api>, maxContextWindow: number): Model<Api> {
  const contextWindow = Math.min(model.contextWindow, maxContextWindow);
  return contextWindow === model.contextWindow ? model : { ...model, contextWindow };
}

export function createPiAgentFactory({
  agentDir,
  characterName,
  llm,
  workerLlm,
  logger,
  modelRuntime,
  sessionMode,
  skillsDirectories = DEFAULT_SKILLS_DIRECTORIES,
  permissions,
  environment = process.env,
  surfaceTextRewrite,
  watchToolCatalog,
  resolveBrowserDisplay = () => sharedBrowserDisplayManager.ensure(),
  extraExtensions,
  evalFeedbackObserver,
  onSessionCreated,
}: PiAgentFactoryOptions): AgentFactory<PiTool> {
  const resolvedCharacterName = characterName.trim();
  if (!resolvedCharacterName) {
    throw new Error("characterName is required");
  }

  setPiCodingAgentDir(agentDir);

  const imageModel = llm.image
    ? resolveConfiguredImageModel(llm.image.provider, llm.image.model, modelRuntime)
    : undefined;
  const surfaceTextModel = surfaceTextRewrite
    ? resolveConfiguredModel(surfaceTextRewrite.provider, surfaceTextRewrite.model, modelRuntime)
    : undefined;
  const restrictedReadAvailable = skillsDirectories.length > 0;

  return {
    async create(
      definition: AgentDefinition,
      createTools: AgentToolsFactory<PiTool>,
      options: AgentCreationOptions,
    ): Promise<AgentRuntime> {
      const linkedUserId = resolveAccessScopeUserId(
        parseAccessScope(options.accessScope),
        options.ownerFeaturesAllowed === true,
      );
      const userEnvironment = linkedUserId
        ? ensureUserEnvironment(resolveUserEnvironment(agentDir, linkedUserId))
        : undefined;
      const workerShell = resolveWorkerShell({
        role: options.role,
        ownerFeaturesAllowed: options.ownerFeaturesAllowed === true,
        environment: userEnvironment,
        homeDirectory: hostHomeDirectory(),
      });
      const sessionCwd = workerShellCwd(workerShell);
      let sessionManager: SessionManager;
      if (options.inheritContextFromSessionFile && options.resumeSession !== true) {
        try {
          sessionManager = createInheritedPiSessionManager(
            agentDir,
            options.sessionKey,
            sessionCwd,
            options.role,
            options.inheritContextFromSessionFile,
          );
        } catch (error) {
          logger.warn(
            {
              err: error,
              event: "session_context_inheritance_failed",
              sessionKey: options.sessionKey,
            },
            "Failed to inherit session context; starting a new session",
          );
          sessionManager = createPiSessionManager(
            agentDir,
            options.sessionKey,
            "new",
            sessionCwd,
            options.role,
          );
        }
      } else {
        sessionManager = createPiSessionManager(
          agentDir,
          options.sessionKey,
          options.resumeSession === true ? "resume" : sessionMode,
          sessionCwd,
          options.role,
        );
      }
      const sessionId = sessionManager.getSessionId();
      const sessionWorkerLlm = options.role.kind === "worker" ? workerLlm : undefined;
      const sessionThinkingLevel = sessionWorkerLlm
        ? sessionWorkerLlm.thinkingLevel
        : llm.thinkingLevel;
      const model =
        options.role.kind === "worker"
          ? withContextWindowCap(
              sessionWorkerLlm
                ? resolveConfiguredModel(
                    sessionWorkerLlm.provider,
                    sessionWorkerLlm.model,
                    modelRuntime,
                  )
                : resolveConfiguredModel(llm.provider, llm.model, modelRuntime),
              WORKER_CONTEXT_WINDOW_TOKENS,
            )
          : withContextWindowRatio(
              resolveConfiguredModel(llm.provider, llm.model, modelRuntime),
              llm.contextWindowRatio,
            );
      const sessionImageModel = imageModel
        ? withOpenCodeSessionHeader(imageModel, sessionId)
        : undefined;
      const imageAnalyzer = sessionImageModel
        ? new PiImageAnalyzer(modelRuntime, sessionImageModel, llm.image?.thinkingLevel)
        : undefined;
      const surfaceTextRewriteMode = surfaceTextRewrite?.mode ?? "before-send";
      const surfaceTextRewritePrefilter = surfaceTextRewrite?.prefilter ?? "wordlist";
      const surfaceTextRewriteTimeoutMs =
        surfaceTextRewrite?.timeoutMs ??
        (surfaceTextRewriteMode === "context-only"
          ? DEFAULT_SURFACE_TEXT_REWRITE_CONTEXT_ONLY_TIMEOUT_MS
          : DEFAULT_SURFACE_TEXT_REWRITE_TIMEOUT_MS);
      const surfaceTextRewriter = surfaceTextModel
        ? surfaceTextRewrite?.format === "plamo-rewrite"
          ? new PiPlamoSurfaceTextRewriter(
              modelRuntime,
              withOpenCodeSessionHeader(surfaceTextModel, sessionId),
              { timeoutMs: surfaceTextRewriteTimeoutMs, prefilter: surfaceTextRewritePrefilter },
            )
          : new PiSurfaceTextRewriter(
              modelRuntime,
              withOpenCodeSessionHeader(surfaceTextModel, sessionId),
              {
                ...(surfaceTextRewrite?.thinkingLevel
                  ? { thinkingLevel: surfaceTextRewrite.thinkingLevel }
                  : {}),
                timeoutMs: surfaceTextRewriteTimeoutMs,
                prefilter: surfaceTextRewritePrefilter,
              },
            )
        : undefined;
      const turnState: PiTurnState = {};
      let agentSession: AgentSession | undefined;
      const toolContext: AgentToolContext = {
        ...(imageAnalyzer
          ? {
              analyzeImage: (prompt) => {
                if (trace.isSessionBlocked()) {
                  throw new Error("Pi session is blocked after the provider returned HTTP 400");
                }
                return imageAnalyzer.analyze(prompt);
              },
            }
          : {}),
        requesterId: () => turnState.requesterId,
        sessionFilePath: () => agentSession?.sessionManager.getSessionFile(),
      };

      const authorization = new ToolAuthorization(
        options.ownerFeaturesAllowed === true ? "owner" : linkedUserId ? "user" : "public",
        permissions,
        restrictedReadAvailable ? new Set(["read"]) : undefined,
        linkedUserId ? { [AGENT_BROWSER_MCP_SERVER_NAME]: "user" } : undefined,
      );
      const sessionBrowserAvailable =
        enablesAgentBrowser(options.role, linkedUserId) &&
        authorization.allowsServer(AGENT_BROWSER_MCP_SERVER_NAME);
      const browserDisplay = sessionBrowserAvailable
        ? await resolveBrowserDisplay().catch((error: unknown) => {
            logger.warn(
              { err: error, event: "browser_display_unavailable" },
              "The headful browser display is unavailable; browser sessions will run headless. Install Xvfb and restart Klein to enable headful browsing.",
            );
            return undefined;
          })
        : undefined;
      const browserProfileDirectory =
        sessionBrowserAvailable && userEnvironment
          ? migrateLegacyAgentBrowserProfile(agentDir, userEnvironment)
          : undefined;
      const workerBashExtension = workerShell
        ? createWorkerShellBashExtension(workerShell, {
            hostEnvironment: environment,
            workerEnvironment: browserProfileDirectory
              ? createAgentBrowserShellEnvironment(browserProfileDirectory, browserDisplay?.display)
              : {},
          })
        : undefined;
      const evalFeedbackExtension =
        evalFeedbackObserver &&
        options.role.kind === "conversation" &&
        parseDiscordChannelId(options.sessionKey) !== undefined
          ? evalFeedbackObserver.createExtension({
              sessionKey: options.sessionKey,
              ownerFeaturesAllowed: options.ownerFeaturesAllowed === true,
            })
          : undefined;
      const allowedTools = filterAuthorizedTools(createTools(toolContext), authorization, {
        role: options.role,
        linkedUserId,
      });
      const watchToolSection = watchToolCatalog
        ? renderWatchToolSection(watchToolCatalog, {
            ownerFeaturesAllowed: options.ownerFeaturesAllowed === true,
          })
        : undefined;
      const customTools = withWatchToolDeclarations(allowedTools, watchToolSection);
      assertSurfaceToolsAllowed(options.role, customTools);
      assertSilentToolsAllowed(options.role, customTools);
      const policy = resolveAgentPolicy(options.role);
      const surfaceTools = customTools.filter((tool) => tool.surface === true);
      const silentToolName =
        options.role.kind === "conversation"
          ? customTools.find((tool) => tool.silent === true)?.name
          : undefined;
      const hasWatchAdd = customTools.some((tool) => tool.name === "watch_add");
      const hasWorkerStart = customTools.some((tool) => tool.name === "worker_start");
      const hasSecretRequest = customTools.some((tool) => tool.name === "secret_request");
      const hasAuthRequest = customTools.some((tool) => tool.name === "auth_request");
      const hasVoiceSpeak = surfaceTools.some((tool) => tool.name === "discord_speak");
      const workerBrowserAvailable =
        enablesAgentBrowser({ kind: "worker", workerId: "" }, linkedUserId) &&
        authorization.allowsServer(AGENT_BROWSER_MCP_SERVER_NAME);
      const workerCodingAvailable =
        options.ownerFeaturesAllowed === true && authorization.allowsTool("coding_session_start");
      const workerSecretsAvailable = linkedUserId !== undefined;
      const sessionCodingAvailable =
        options.role.kind === "worker" &&
        customTools.some((tool) => tool.name === "coding_session_start");
      const excludedSkillNames = excludedSkillNamesFor(
        {
          browser: sessionBrowserAvailable,
          coding: sessionCodingAvailable,
        },
        options.role.kind === "worker" ? "worker" : "conversation",
        { ownerFeaturesAllowed: options.ownerFeaturesAllowed === true },
      );
      const delegatedWorkerShell = userEnvironment
        ? options.ownerFeaturesAllowed === true
          ? "host"
          : "sandbox"
        : undefined;
      const workerDelegationSection =
        hasWorkerStart && !hasVoiceSpeak
          ? renderWorkerDelegationSection({
              browserAvailable: workerBrowserAvailable,
              codingAvailable: workerCodingAvailable,
              shell: delegatedWorkerShell,
              secretsAvailable: workerSecretsAvailable,
              watchAvailable: hasWatchAdd,
            })
          : undefined;
      const workerSecretsSection =
        hasSecretRequest || hasAuthRequest
          ? renderWorkerSecretsSection({ authAvailable: hasAuthRequest })
          : undefined;
      const systemPrompt = [
        definition.systemPrompt,
        ...(workerDelegationSection ? [workerDelegationSection] : []),
        ...(workerSecretsSection ? [workerSecretsSection] : []),
      ]
        .filter(Boolean)
        .join("\n\n");
      const { session, trace } = await bootstrapPiSession({
        cwd: process.cwd(),
        agentDir,
        modelRuntime,
        sessionManager,
        model,
        sessionId,
        logger,
        traceFields: {
          component: "pi-runtime",
          role: options.role.kind,
          sessionKey: options.sessionKey,
        },
        createResourceLoader: ({ settingsManager, trace: loaderTrace }) =>
          createResourceLoader(
            agentDir,
            systemPrompt,
            settingsManager,
            logger,
            skillsDirectories,
            loaderTrace,
            authorization,
            {
              characterName: resolvedCharacterName,
              surfaceTools,
              silentToolName,
              surfaceTextRewriter,
              surfaceTextRewriteMode,
              backgroundCompactionLeadTokens: llm.compaction?.backgroundTokens,
              excludedSkillNames,
              workerBashExtension,
              extraExtensions: [
                ...(extraExtensions ?? []),
                ...(evalFeedbackExtension ? [evalFeedbackExtension] : []),
                ...(sessionBrowserAvailable && userEnvironment && browserProfileDirectory
                  ? [
                      createAgentBrowserMcpExtension({
                        session: agentBrowserSessionName(userEnvironment.userId),
                        profileDirectory: browserProfileDirectory,
                        display: browserDisplay?.display,
                        namespace: "klein",
                      }),
                    ]
                  : []),
              ],
            },
          ),
        configureSettings: (settingsManager) => {
          // Why: Select the initial tools without restricting MCP tools registered after startup.
          // Why: defaultTools overrides exposure gating, so deferred/codemode tools must be omitted here.
          settingsManager.applyOverrides({
            defaultTools: [
              ...DEFAULT_EXTENSION_TOOL_NAMES,
              ...customTools
                .filter((tool) => isInitialActiveCustomTool(tool))
                .map((tool) => tool.name),
            ],
          });
        },
        customTools,
        thinkingLevel: sessionThinkingLevel,
        excludeTools: [
          ...(restrictedReadAvailable ? [] : ["read"]),
          ...(workerShell ? [] : ["bash"]),
          "edit",
          "write",
          "grep",
          "find",
          "ls",
          "powershell",
        ],
        // Why: PiAgentRuntime attaches the trace when it wraps the session.
        attachTrace: false,
      });
      agentSession = session;
      await session.bindExtensions({});

      if (
        options.initialContext &&
        !session.sessionManager.getBranch().some((entry) => {
          return (
            entry.type === "custom_message" && entry.customType === HANDOFF_CUSTOM_MESSAGE_TYPE
          );
        })
      ) {
        await session.sendCustomMessage({
          content: options.initialContext,
          customType: HANDOFF_CUSTOM_MESSAGE_TYPE,
          display: false,
        });
      }

      const onSessionDispose = onSessionCreated?.(session, options);

      return new PiAgentRuntime(
        session,
        imageAnalyzer,
        trace,
        modelRuntime,
        typeof onSessionDispose === "function" ? onSessionDispose : undefined,
        policy.assistantText,
        turnState,
        resolvedCharacterName,
      );
    },
  };
}
