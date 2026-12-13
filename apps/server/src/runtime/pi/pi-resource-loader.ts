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
import webAccessExtension from "pi-web-access";

import type { AgentTool } from "@agents/core/agent-tool";
import type { SurfaceTextRewriter } from "@agents/core/surface-text-rewriter";
import { createBackgroundCompactionExtension } from "./background-compaction";
import { createFxtwitterFetchExtension } from "./fxtwitter-fetch";
import { HANDOFF_COMPACTION_INSTRUCTIONS } from "./handoff-summary";
import { createAssistantTextContextExtension } from "./pi-assistant-text-normalizer";
import { loadKleinMcpConfig } from "./pi-mcp-config";
import { setEmbeddedQuickJSWasmPath } from "./pi-internals";
import { createTurnContextExtension } from "./pi-turn-context";
import type { PiRuntimeTrace } from "./pi-runtime-trace";
import { resolveQuickJsWasmPath } from "./quickjs-wasm";
import {
  createSurfaceTextRewriteExtension,
  type SurfaceTextRewriteMode,
} from "./surface-text-rewrite-extension";
import type { ToolAuthorization } from "./tool-permissions";

export const DEFAULT_SKILLS_DIRECTORIES: readonly string[] = [
  "config/klein/skills",
  "config/skills",
];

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
    readonly normalizeAssistantText?: boolean;
    readonly surfaceTools?: readonly AgentTool[];
    readonly surfaceTextRewriter?: SurfaceTextRewriter;
    readonly surfaceTextRewriteMode?: SurfaceTextRewriteMode;
    readonly backgroundCompactionLeadTokens?: number;
    readonly extraExtensions?: readonly ExtensionFactory[];
    readonly excludedSkillNames?: ReadonlySet<string>;
  },
): DefaultResourceLoader {
  setEmbeddedQuickJSWasmPath(resolveQuickJsWasmPath());
  const wrap = (factory: ExtensionFactory) =>
    authorization ? authorization.wrap(factory) : factory;
  const excludedSkillNames = options?.excludedSkillNames;
  const additionalSkillPaths = skillsDirectories
    .map((directory) => resolve(process.cwd(), directory))
    .filter((directory) => existsSync(directory));
  return new DefaultResourceLoader({
    cwd: process.cwd(),
    agentDir,
    extensionFactories: [
      webAccessExtension,
      wrap(createCodemodeExtension({ mode: "on", models: false })),
      ...(options?.normalizeAssistantText === false
        ? []
        : [createAssistantTextContextExtension(options?.surfaceTools)]),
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
      createBackgroundCompactionExtension(settingsManager, {
        ...(options?.characterName?.trim()
          ? {
              handoff: {
                instructions: HANDOFF_COMPACTION_INSTRUCTIONS,
                characterName: options.characterName.trim(),
              },
            }
          : {}),
        leadTokens: options?.backgroundCompactionLeadTokens,
        logger,
      }),
      createFxtwitterFetchExtension(),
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
    settingsManager,
    additionalSkillPaths,
    ...(excludedSkillNames && excludedSkillNames.size > 0
      ? {
          skillsOverride: (base) => ({
            ...base,
            skills: base.skills.filter((skill) => !excludedSkillNames.has(skill.name)),
          }),
        }
      : {}),
    noContextFiles: true,
    noExtensions: true,
    noPromptTemplates: true,
    noSkills: true,
    noThemes: true,
    systemPrompt,
  });
}
