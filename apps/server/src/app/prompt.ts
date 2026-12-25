import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { PUBLIC_ACCESS_SCOPE, type AccessScope } from "@shared/kernel/access";

export const DEFAULT_SYSTEM_PROMPT_PATH = "config/klein/SOUL.md";
export const PROACTIVITY_PROMPT_PATH = "config/PROACTIVITY.md";

export interface ConversationPromptCapabilities {
  readonly owner: boolean;
  readonly initiative: boolean;
  readonly selfDirected: boolean;
}

export interface ConversationPromptSources {
  readonly soul: string;
  readonly proactivity?: string;
}

export const NO_PROMPT_CAPABILITIES: ConversationPromptCapabilities = {
  owner: false,
  initiative: false,
  selfDirected: false,
};

const PROMPT_CAPABILITY_KEYS = new Set<keyof ConversationPromptCapabilities>([
  "owner",
  "initiative",
  "selfDirected",
]);

const PROMPT_CAPABILITY_ALIASES: Readonly<Record<string, keyof ConversationPromptCapabilities>> = {
  owner: "owner",
  initiative: "initiative",
  "self-directed": "selfDirected",
};

const CONDITION_OPEN_PATTERN = /^\s*<!--\s*only:\s*([^>]*?)\s*-->\s*$/u;
const CONDITION_CLOSE_PATTERN = /^\s*<!--\s*\/only\s*-->\s*$/u;

interface PromptSegment {
  readonly lines: readonly string[];
  readonly conditions: readonly (keyof ConversationPromptCapabilities)[];
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

export async function loadPromptFile(promptPath = DEFAULT_SYSTEM_PROMPT_PATH): Promise<string> {
  const resolvedPromptPath = resolve(promptPath);

  let content: string;
  try {
    content = await readFile(resolvedPromptPath, "utf8");
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      throw new Error(`System prompt was not found: ${resolvedPromptPath}`, {
        cause: error,
      });
    }

    throw new Error(`Failed to read system prompt: ${resolvedPromptPath}`, {
      cause: error,
    });
  }

  const prompt = content.trim();
  if (!prompt) {
    throw new Error(`System prompt is empty: ${resolvedPromptPath}`);
  }

  return prompt;
}

function parseCapabilityNames(raw: string): readonly (keyof ConversationPromptCapabilities)[] {
  const names = raw
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  if (names.length === 0) {
    throw new Error("Conditional prompt section is missing a capability name");
  }

  return names.map((name) => {
    const key = PROMPT_CAPABILITY_ALIASES[name];
    if (key === undefined || !PROMPT_CAPABILITY_KEYS.has(key)) {
      throw new Error(`Unknown prompt capability: ${name}`);
    }
    return key;
  });
}

function parsePromptTemplate(template: string): readonly PromptSegment[] {
  const segments: PromptSegment[] = [];
  const frames: (readonly (keyof ConversationPromptCapabilities)[])[] = [];
  let lines: string[] = [];

  const flush = () => {
    if (lines.length === 0) return;
    segments.push({ lines, conditions: frames.flat() });
    lines = [];
  };

  for (const line of template.replaceAll(/\r\n?/gu, "\n").split("\n")) {
    const open = CONDITION_OPEN_PATTERN.exec(line);
    if (open) {
      flush();
      frames.push(parseCapabilityNames(open[1] ?? ""));
      continue;
    }
    if (CONDITION_CLOSE_PATTERN.test(line)) {
      if (frames.length === 0) {
        throw new Error("Conditional prompt section closed without a matching open");
      }
      flush();
      frames.pop();
      continue;
    }
    lines.push(line);
  }
  if (frames.length > 0) {
    throw new Error("Conditional prompt section was not closed");
  }
  flush();
  return segments;
}

function normalizePromptText(text: string): string {
  return text
    .replaceAll(/\r\n?/gu, "\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
}

export function renderConditionalPrompt(
  template: string,
  capabilities: ConversationPromptCapabilities,
): string {
  const included = parsePromptTemplate(template)
    .filter((segment) => segment.conditions.every((condition) => capabilities[condition]))
    .map((segment) => segment.lines.join("\n"));
  return normalizePromptText(included.join("\n"));
}

export async function loadConversationPromptSources(options: {
  readonly systemPromptFile: string;
  readonly proactivityPromptFile?: string;
}): Promise<ConversationPromptSources> {
  const soul = await loadPromptFile(options.systemPromptFile);
  const proactivity =
    options.proactivityPromptFile === undefined
      ? undefined
      : await loadPromptFile(options.proactivityPromptFile);

  // Why: Fail at startup on malformed prompt markers instead of at the first agent creation.
  parsePromptTemplate(soul);
  if (proactivity !== undefined) parsePromptTemplate(proactivity);

  return proactivity === undefined ? { soul } : { soul, proactivity };
}

export function renderConversationSystemPrompt(
  sources: ConversationPromptSources,
  capabilities: ConversationPromptCapabilities,
): string {
  const parts = [renderConditionalPrompt(sources.soul, capabilities)];
  if (sources.proactivity !== undefined) {
    parts.push(renderConditionalPrompt(sources.proactivity, capabilities));
  }
  return parts.join("\n\n");
}

export function resolveConversationPromptCapabilities(options: {
  readonly ownerFeaturesAllowed: boolean;
  readonly accessScope: AccessScope | undefined;
  readonly proactivityEnabled: boolean;
  readonly initiativeAvailable: boolean;
  readonly selfDirectedCheckInsEnabled: boolean;
}): ConversationPromptCapabilities {
  const nonPublicScope =
    options.accessScope !== undefined && options.accessScope !== PUBLIC_ACCESS_SCOPE;
  // Security: Bystanders share the owner access scope but must not receive owner-only prompts.
  const ownerScopeWithoutFeatures =
    options.accessScope?.startsWith("owner:") === true && !options.ownerFeaturesAllowed;
  return {
    owner: options.ownerFeaturesAllowed,
    initiative:
      options.proactivityEnabled &&
      options.initiativeAvailable &&
      nonPublicScope &&
      !ownerScopeWithoutFeatures,
    selfDirected:
      options.proactivityEnabled &&
      options.ownerFeaturesAllowed &&
      options.selfDirectedCheckInsEnabled,
  };
}
