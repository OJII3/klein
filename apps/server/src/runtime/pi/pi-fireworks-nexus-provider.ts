import {
  createProvider,
  envApiKeyAuth,
  type Api,
  type AnthropicMessagesCompat,
  type Model,
  type ModelCost,
  type ModelInputLimits,
  type ModelInputModality,
  type Provider,
  type ProviderStreams,
  type RefreshModelsContext,
  type StreamOptions,
  type ThinkingLevelMap,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";

import {
  FIREWORKS_NEXUS_ENVIRONMENT_VARIABLES,
  FIREWORKS_NEXUS_PROVIDER_ID,
} from "@shared/model/llm/model-provider-registry";
import { isRecord } from "@shared/kernel/type-guards";

export { FIREWORKS_NEXUS_PROVIDER_ID };
export const FIREWORKS_NEXUS_API_KEY_ENV = FIREWORKS_NEXUS_ENVIRONMENT_VARIABLES[0];
export const FIREWORKS_NEXUS_BASE_URL = "https://api.fireworks.ai/inference";

const FIREWORKS_NEXUS_MODELS_URL = "https://api.fireworks.ai/v1/serverless/models?use_cases=coding";
const FIREWORKS_NEXUS_MODEL_REQUEST_TIMEOUT_MS = 10_000;
const FIREWORKS_NEXUS_DEFAULT_CONTEXT_WINDOW = 1_048_576;
const FIREWORKS_NEXUS_DEFAULT_MAX_TOKENS = 131_072;

const FIREWORKS_NEXUS_THINKING_LEVEL_MAP: ThinkingLevelMap = {
  off: null,
  minimal: null,
  low: "low",
  medium: null,
  high: "high",
  xhigh: null,
  max: "max",
};

const FIREWORKS_NEXUS_API_COMPAT: AnthropicMessagesCompat = {
  allowEmptySignature: true,
  sendSessionAffinityHeaders: true,
  supportsEagerToolInputStreaming: false,
  supportsCacheControlOnTools: false,
  supportsLongCacheRetention: false,
  forceAdaptiveThinking: true,
  supportsMidConvoSystemMessages: true,
  supportsMidConvoToolChanges: true,
};

const FIREWORKS_NEXUS_IMAGE_INPUT_LIMITS: ModelInputLimits = {
  images: {
    resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4_718_592, jpegQuality: 80 },
  },
};

const FIREWORKS_NEXUS_BUNDLED_MODELS: readonly Model<"anthropic-messages">[] = [
  {
    id: "auto",
    name: "Nexus Auto",
    api: "anthropic-messages",
    provider: FIREWORKS_NEXUS_PROVIDER_ID,
    baseUrl: FIREWORKS_NEXUS_BASE_URL,
    reasoning: true,
    thinkingLevelMap: FIREWORKS_NEXUS_THINKING_LEVEL_MAP,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_048_575,
    maxTokens: 131_072,
    compat: FIREWORKS_NEXUS_API_COMPAT,
  },
  {
    id: "accounts/fireworks/models/deepseek-v4p1-flash-1214",
    name: "DeepSeek V4.1 Flash 1214",
    api: "anthropic-messages",
    provider: FIREWORKS_NEXUS_PROVIDER_ID,
    baseUrl: FIREWORKS_NEXUS_BASE_URL,
    reasoning: true,
    thinkingLevelMap: FIREWORKS_NEXUS_THINKING_LEVEL_MAP,
    input: ["text", "image"],
    cost: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
    contextWindow: 1_048_576,
    maxTokens: 384_000,
    compat: FIREWORKS_NEXUS_API_COMPAT,
    inputLimits: FIREWORKS_NEXUS_IMAGE_INPUT_LIMITS,
  },
  {
    id: "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast",
    name: "DeepSeek V4.1 Flash 1214 Ultra-fast",
    api: "anthropic-messages",
    provider: FIREWORKS_NEXUS_PROVIDER_ID,
    baseUrl: FIREWORKS_NEXUS_BASE_URL,
    reasoning: true,
    thinkingLevelMap: FIREWORKS_NEXUS_THINKING_LEVEL_MAP,
    input: ["text", "image"],
    cost: { input: 0.375, output: 1.5, cacheRead: 0.0075, cacheWrite: 0 },
    contextWindow: 1_048_576,
    maxTokens: 384_000,
    compat: FIREWORKS_NEXUS_API_COMPAT,
    inputLimits: FIREWORKS_NEXUS_IMAGE_INPUT_LIMITS,
  },
];

function isAnthropicMessagesModel(
  model: Model<"openai-completions" | "anthropic-messages">,
): model is Model<"anthropic-messages"> {
  return model.api === "anthropic-messages";
}

function toFireworksNexusModel(
  model: Model<"openai-completions" | "anthropic-messages">,
): Model<"anthropic-messages"> {
  const builtinCompat = isAnthropicMessagesModel(model) ? model.compat : undefined;
  return {
    ...model,
    api: "anthropic-messages",
    provider: FIREWORKS_NEXUS_PROVIDER_ID,
    baseUrl: FIREWORKS_NEXUS_BASE_URL,
    compat: {
      ...builtinCompat,
      ...FIREWORKS_NEXUS_API_COMPAT,
    },
  };
}

const FIREWORKS_NEXUS_BUILTIN_MODELS: readonly Model<"anthropic-messages">[] = getBuiltinModels(
  "fireworks",
).map((model) => toFireworksNexusModel(model));

const FIREWORKS_NEXUS_BUILTIN_BY_ID = new Map(
  FIREWORKS_NEXUS_BUILTIN_MODELS.map((model) => [model.id, model]),
);

function mergeModels(
  preferred: readonly Model<"anthropic-messages">[],
  fallback: readonly Model<"anthropic-messages">[],
): Model<"anthropic-messages">[] {
  const merged = new Map<string, Model<"anthropic-messages">>();
  for (const model of preferred) {
    if (!merged.has(model.id)) merged.set(model.id, model);
  }
  for (const model of fallback) {
    if (!merged.has(model.id)) merged.set(model.id, model);
  }
  return [...merged.values()];
}

const FIREWORKS_NEXUS_STATIC_MODELS = mergeModels(
  FIREWORKS_NEXUS_BUNDLED_MODELS,
  FIREWORKS_NEXUS_BUILTIN_MODELS,
);

function readString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readNumber(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readPositiveNumber(value: unknown): number | undefined {
  const number = readNumber(value);
  return number !== undefined && number > 0 ? number : undefined;
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = [
    ...new Set(
      value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ];
  return items.length > 0 ? items : undefined;
}

function uniqueStrings(values: readonly (string | undefined)[]): string[] {
  return [
    ...new Set(values.filter((value): value is string => value !== undefined && value.length > 0)),
  ];
}

function readModalities(value: unknown): readonly ModelInputModality[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.includes("image") ? ["text", "image"] : ["text"];
}

function parsePricing(value: unknown): ModelCost {
  const cost: ModelCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  if (!Array.isArray(value)) return cost;
  for (const item of value) {
    if (!isRecord(item)) continue;
    const sku = readString(item.sku)?.toLowerCase();
    const amount = readNumber(item.amount);
    if (!sku || amount === undefined || amount < 0) continue;
    // External: Fireworks reports pricing in USD per 1M tokens, the same unit as ModelCost rates.
    if (sku.includes("cache") && sku.includes("write")) {
      cost.cacheWrite = amount;
    } else if (sku.includes("output")) {
      cost.output = amount;
    } else if (sku.includes("uncached")) {
      cost.input = amount;
    } else if (sku.includes("cached") || (sku.includes("cache") && sku.includes("read"))) {
      cost.cacheRead = amount;
    } else if (sku.includes("input")) {
      cost.input = amount;
    }
  }
  return cost;
}

interface FireworksNexusApiEntry {
  readonly candidateIds: readonly string[];
  readonly name: string;
  readonly input: readonly ModelInputModality[];
  readonly cost: ModelCost;
  readonly contextWindow: number;
  readonly maxTokens: number;
}

function parseApiEntry(value: Record<string, unknown>): FireworksNexusApiEntry | undefined {
  const entryId = readString(value.id);
  const usageIdentifier = readString(value.usage_identifier);
  const aliases = readStringArray(value.aliases) ?? [];
  const candidateIds = uniqueStrings(
    usageIdentifier === "auto"
      ? ["auto"]
      : usageIdentifier !== undefined
        ? [usageIdentifier, ...aliases]
        : [entryId, ...aliases],
  );
  if (candidateIds.length === 0) return undefined;
  return {
    candidateIds,
    name: readString(value.display_name) ?? entryId ?? candidateIds[0],
    input: readModalities(value.input_modalities) ?? ["text"],
    cost: parsePricing(value.pricing),
    contextWindow:
      readPositiveNumber(value.context_length) ?? FIREWORKS_NEXUS_DEFAULT_CONTEXT_WINDOW,
    maxTokens:
      readPositiveNumber(value.max_completion_tokens) ??
      readPositiveNumber(value.max_output_tokens) ??
      FIREWORKS_NEXUS_DEFAULT_MAX_TOKENS,
  };
}

function buildApiModel(id: string, entry: FireworksNexusApiEntry): Model<"anthropic-messages"> {
  return {
    id,
    name: entry.name,
    api: "anthropic-messages",
    provider: FIREWORKS_NEXUS_PROVIDER_ID,
    baseUrl: FIREWORKS_NEXUS_BASE_URL,
    reasoning: true,
    thinkingLevelMap: FIREWORKS_NEXUS_THINKING_LEVEL_MAP,
    input: [...entry.input],
    cost: entry.cost,
    contextWindow: entry.contextWindow,
    maxTokens: entry.maxTokens,
    compat: FIREWORKS_NEXUS_API_COMPAT,
  };
}

function entryModeRank(value: Record<string, unknown>): number {
  const mode = readString(value.serverless_mode)?.toLowerCase();
  const tier = readString(value.service_tier)?.toLowerCase();
  if (mode === "standard") return 0;
  if (mode === undefined && tier === undefined) return 0;
  return 1;
}

function parseCatalog(value: unknown): Model<"anthropic-messages">[] {
  if (!isRecord(value) || !Array.isArray(value.data)) return [];
  const entries = value.data
    .filter((item): item is Record<string, unknown> => isRecord(item))
    .map((item, index) => ({ item, index, rank: entryModeRank(item) }))
    .toSorted((left, right) => left.rank - right.rank || left.index - right.index);
  const models = new Map<string, Model<"anthropic-messages">>();
  for (const { item } of entries) {
    const entry = parseApiEntry(item);
    if (!entry) continue;
    for (const candidateId of entry.candidateIds) {
      if (models.has(candidateId)) continue;
      models.set(
        candidateId,
        FIREWORKS_NEXUS_BUILTIN_BY_ID.get(candidateId) ?? buildApiModel(candidateId, entry),
      );
    }
  }
  return [...models.values()];
}

async function fetchCatalog(context: RefreshModelsContext): Promise<Model<"anthropic-messages">[]> {
  const apiKey = context.credential?.type === "api_key" ? context.credential.key : undefined;
  const signal = AbortSignal.any([
    context.signal,
    AbortSignal.timeout(FIREWORKS_NEXUS_MODEL_REQUEST_TIMEOUT_MS),
  ]);
  try {
    const response = await fetch(FIREWORKS_NEXUS_MODELS_URL, {
      headers: {
        Accept: "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal,
    });
    if (!response.ok) {
      throw new Error(`Fireworks Nexus model catalog request failed (${response.status})`);
    }
    const fetched = parseCatalog(await response.json());
    if (fetched.length === 0) {
      throw new Error("Fireworks Nexus model catalog response contained no models");
    }
    return mergeModels(FIREWORKS_NEXUS_STATIC_MODELS, fetched);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Fireworks Nexus model catalog was empty or unavailable: ${reason}`, {
      cause: error,
    });
  }
}

const FIREWORKS_NEXUS_DEFERRED_PLACEHOLDER_TOOL = "__pi_deferred_placeholder__";
const FIREWORKS_NEXUS_INLINE_TOOLS_BETA = "inline-tools-2026-09-15";
const FIREWORKS_NEXUS_MID_CONVO_TOOL_CHANGES_BETA = "mid-conversation-tool-changes-2026-07-01";

export function rewriteFireworksNexusPayload(payload: unknown): unknown {
  if (!isRecord(payload)) return payload;

  const deferredTools: Record<string, unknown>[] = [];
  const seenDeferredToolNames = new Set<string>();

  let messages = payload.messages;
  if (Array.isArray(payload.messages)) {
    const sourceMessages: unknown[] = payload.messages;
    const rewrittenMessages: unknown[] = [];
    for (const message of sourceMessages) {
      if (!isRecord(message) || message.role !== "system" || !Array.isArray(message.content)) {
        rewrittenMessages.push(message);
        continue;
      }
      const sourceContent: unknown[] = message.content;
      const content: unknown[] = [];
      let changed = false;
      for (const block of sourceContent) {
        if (
          !isRecord(block) ||
          block.type !== "tool_addition" ||
          !isRecord(block.tool) ||
          block.tool.type !== "tool_definition"
        ) {
          content.push(block);
          continue;
        }
        const definition = isRecord(block.tool.definition) ? block.tool.definition : {};
        const name = definition.name;
        if (typeof name !== "string" || name.length === 0) {
          content.push(block);
          continue;
        }
        if (!seenDeferredToolNames.has(name)) {
          seenDeferredToolNames.add(name);
          deferredTools.push({
            name,
            description: typeof definition.description === "string" ? definition.description : "",
            input_schema: isRecord(definition.input_schema)
              ? definition.input_schema
              : { type: "object", properties: {} },
            defer_loading: true,
          });
        }
        changed = true;
        content.push({ ...block, tool: { type: "tool_reference", name } });
      }
      rewrittenMessages.push(changed ? { ...message, content } : message);
    }
    messages = rewrittenMessages;
  }

  const hasTools = Array.isArray(payload.tools);
  const existingTools: unknown[] = Array.isArray(payload.tools) ? payload.tools : [];
  const declaredToolNames = new Set<string>();
  const retainedTools = existingTools.filter((tool) => {
    if (isRecord(tool) && tool.name === FIREWORKS_NEXUS_DEFERRED_PLACEHOLDER_TOOL) return false;
    if (isRecord(tool) && typeof tool.name === "string") declaredToolNames.add(tool.name);
    return true;
  });
  const additions = deferredTools.filter((tool) => {
    const name = tool.name;
    if (typeof name !== "string" || declaredToolNames.has(name)) return false;
    declaredToolNames.add(name);
    return true;
  });
  const tools = [...retainedTools, ...additions];

  const existingBetas = Array.isArray(payload.betas)
    ? payload.betas.filter((beta): beta is string => typeof beta === "string")
    : [];
  const betas = [
    ...new Set([
      ...existingBetas.filter((beta) => beta !== FIREWORKS_NEXUS_INLINE_TOOLS_BETA),
      FIREWORKS_NEXUS_MID_CONVO_TOOL_CHANGES_BETA,
    ]),
  ];

  return {
    ...payload,
    ...(hasTools || tools.length > 0 ? { tools } : {}),
    ...(Array.isArray(payload.messages) ? { messages } : {}),
    betas,
  };
}

function withFireworksNexusPayloadRewrite(options: StreamOptions | undefined): StreamOptions {
  const callerOnPayload = options?.onPayload;
  const onPayload: NonNullable<StreamOptions["onPayload"]> = async (payload, model) => {
    const rewritten = rewriteFireworksNexusPayload(payload);
    if (!callerOnPayload) return rewritten;
    const callerResult = await callerOnPayload(rewritten, model);
    return callerResult === undefined ? rewritten : rewriteFireworksNexusPayload(callerResult);
  };
  return { ...options, onPayload };
}

// Why: custom models in models.json can carry the legacy openai-completions baseUrl (/inference/v1) and partial compat.
function normalizeFireworksNexusRequestModel(model: Model<Api>): Model<Api> {
  return {
    ...model,
    api: "anthropic-messages",
    baseUrl: FIREWORKS_NEXUS_BASE_URL,
    compat: {
      ...model.compat,
      ...FIREWORKS_NEXUS_API_COMPAT,
    },
  };
}

function createFireworksNexusApi(): ProviderStreams {
  const api = anthropicMessagesApi();
  return {
    stream: (model, context, options) =>
      api.stream(
        normalizeFireworksNexusRequestModel(model),
        context,
        withFireworksNexusPayloadRewrite(options),
      ),
    streamSimple: (model, context, options) =>
      api.streamSimple(
        normalizeFireworksNexusRequestModel(model),
        context,
        withFireworksNexusPayloadRewrite(options),
      ),
  };
}

export function createFireworksNexusProvider(): Provider {
  return createProvider({
    id: FIREWORKS_NEXUS_PROVIDER_ID,
    name: "Fireworks Nexus",
    baseUrl: FIREWORKS_NEXUS_BASE_URL,
    auth: {
      apiKey: envApiKeyAuth("Fireworks Nexus API key", FIREWORKS_NEXUS_ENVIRONMENT_VARIABLES),
    },
    models: FIREWORKS_NEXUS_STATIC_MODELS,
    api: createFireworksNexusApi(),
    fetchModels: fetchCatalog,
  });
}
