import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Logger } from "pino";

import {
  DefaultResourceLoader,
  SettingsManager,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import { createBackgroundCompactionExtension } from "@klein/pi-background-compaction";
import { createRestrictedReadExtension } from "@klein/pi-restricted-read";
import type { PiRuntimeTrace } from "@klein/pi-runtime-trace";
import { createWebToolsExtension } from "@klein/pi-web";

import type { AgentTool } from "@agents/core/agent-tool";
import type { SurfaceTextRewriter } from "@agents/core/surface-text-rewriter";
import { createHandoffSummarizer, HANDOFF_COMPACTION_INSTRUCTIONS } from "./handoff-summary";
import { createConversationTurnProtocolExtension } from "./pi-conversation-turn-protocol";
import { loadKleinMcpConfig } from "./pi-mcp-config";
import { setEmbeddedQuickJSWasmPath } from "./pi-internals";
import { createTurnContextExtension } from "./pi-turn-context";
import { resolveQuickJsWasmPath } from "@shared/kernel/quickjs-wasm";
import {
  createSurfaceTextRewriteExtension,
  type SurfaceTextRewriteMode,
} from "./surface-text-rewrite-extension";
import type { ToolAuthorization } from "./tool-permissions";

export const DEFAULT_SKILLS_DIRECTORIES: readonly string[] = [
  "config/klein/skills",
  "config/skills",
];

export interface PiDefaultResourceLoaderOptions {
  readonly cwd: string;
  readonly agentDir: string;
  readonly settingsManager: SettingsManager;
  readonly extensionFactories?: readonly ExtensionFactory[];
  readonly additionalSkillPaths?: readonly string[];
  readonly excludedSkillNames?: ReadonlySet<string>;
  readonly systemPrompt?: string;
  readonly appendSystemPrompt?: string;
  readonly noContextFiles?: boolean;
}

export function createDefaultPiResourceLoader(
  options: PiDefaultResourceLoaderOptions,
): DefaultResourceLoader {
  const excludedSkillNames = options.excludedSkillNames;
  return new DefaultResourceLoader({
    cwd: options.cwd,
    agentDir: options.agentDir,
    settingsManager: options.settingsManager,
    extensionFactories: [...(options.extensionFactories ?? [])],
    additionalSkillPaths: [...(options.additionalSkillPaths ?? [])],
    ...(excludedSkillNames && excludedSkillNames.size > 0
      ? {
          skillsOverride: (base) => ({
            ...base,
            skills: base.skills.filter((skill) => !excludedSkillNames.has(skill.name)),
          }),
        }
      : {}),
    noContextFiles: options.noContextFiles ?? true,
    noExtensions: true,
    noPromptTemplates: true,
    noSkills: true,
    noThemes: true,
    ...(options.systemPrompt !== undefined ? { systemPrompt: options.systemPrompt } : {}),
    ...(options.appendSystemPrompt ? { appendSystemPrompt: [options.appendSystemPrompt] } : {}),
  });
}

export function createResourceLoader(
  agentDir: string,
  systemPrompt: string,
  settingsManager: SettingsManager,
  logger?: Logger,
  skillsDirectories: readonly string[] = DEFAULT_SKILLS_DIRECTORIES,
  trace?: PiRuntimeTrace,
  authorization?: ToolAuthorization,
  options?: {
    readonly characterName?: string;
    readonly surfaceTools?: readonly AgentTool[];
    readonly silentToolName?: string;
    readonly surfaceTextRewriter?: SurfaceTextRewriter;
    readonly surfaceTextRewriteMode?: SurfaceTextRewriteMode;
    readonly backgroundCompactionLeadTokens?: number;
    readonly extraExtensions?: readonly ExtensionFactory[];
    readonly excludedSkillNames?: ReadonlySet<string>;
    readonly workerBashExtension?: ExtensionFactory;
  },
): DefaultResourceLoader {
  setEmbeddedQuickJSWasmPath(resolveQuickJsWasmPath());
  const wrap = (factory: ExtensionFactory) =>
    authorization ? authorization.wrap(factory) : factory;
  const characterName = options?.characterName?.trim();
  const excludedSkillNames = options?.excludedSkillNames;
  const resolvedSkillsDirectories = skillsDirectories.map((directory) =>
    resolve(process.cwd(), directory),
  );
  const additionalSkillPaths = resolvedSkillsDirectories.filter((directory) =>
    existsSync(directory),
  );
  return createDefaultPiResourceLoader({
    cwd: process.cwd(),
    agentDir,
    settingsManager,
    extensionFactories: [
      wrap(createCodemodeExtension({ mode: "on", models: false })),
      wrap(createWebToolsExtension()),
      ...(options?.silentToolName
        ? [
            createConversationTurnProtocolExtension(
              options.surfaceTools ?? [],
              options.silentToolName,
            ),
          ]
        : []),
      createTurnContextExtension(),
      wrap(createToolSearchExtension()),
      wrap(
        createMcpExtension(
          authorization
            ? {
                loadConfig: () => {
                  const config = loadKleinMcpConfig(agentDir);
                  authorization.rememberServers(config.servers.map((server) => server.name));
                  return {
                    ...config,
                    servers: config.servers.filter((server) =>
                      authorization.allowsServer(server.name),
                    ),
                  };
                },
              }
            : undefined,
        ),
      ),
      createBackgroundCompactionExtension({
        settings: settingsManager,
        handoff: characterName
          ? {
              instructions: HANDOFF_COMPACTION_INSTRUCTIONS,
              summarize: createHandoffSummarizer(characterName),
            }
          : undefined,
        leadTokens: options?.backgroundCompactionLeadTokens,
        logger,
      }),
      ...(resolvedSkillsDirectories.length > 0
        ? [
            wrap(
              createRestrictedReadExtension({
                roots: resolvedSkillsDirectories,
                label: "Read Skill File",
                description:
                  "Read a text file from the configured skills directories. Use this to load a skill's SKILL.md and its references. Paths outside the skills directories are rejected.",
                promptSnippet:
                  "Read a skill's SKILL.md and references from the configured skills directories.",
                promptGuidelines: [
                  "Use read only for files under the configured skills directories.",
                ],
                subject: "Skill file",
                rootSubject: "Skills directory",
              }),
            ),
          ]
        : []),
      ...(options?.workerBashExtension ? [wrap(options.workerBashExtension)] : []),
      ...(trace ? [trace.extension] : []),
      ...(authorization ? [authorization.extension] : []),
      ...(options?.surfaceTextRewriter
        ? [
            createSurfaceTextRewriteExtension(
              options.surfaceTools ?? [],
              options.surfaceTextRewriter,
              {
                logger,
                ...(options.surfaceTextRewriteMode ? { mode: options.surfaceTextRewriteMode } : {}),
              },
            ),
          ]
        : []),
      ...(options?.extraExtensions ?? []),
    ],
    additionalSkillPaths,
    excludedSkillNames,
    noContextFiles: true,
    systemPrompt,
  });
}
