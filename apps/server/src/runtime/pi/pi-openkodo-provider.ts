import {
  createProvider,
  envApiKeyAuth,
  type Model,
  type ModelCost,
  type ModelInputModality,
  type Provider,
  type RefreshModelsContext,
  type ThinkingLevelMap,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

import {
  OPENKODO_ENVIRONMENT_VARIABLES,
  OPENKODO_PROVIDER_ID,
} from "@shared/contracts/model-provider-registry";
import { isRecord } from "@shared/kernel/type-guards";

export { OPENKODO_PROVIDER_ID };
export const OPENKODO_API_KEY_ENV = OPENKODO_ENVIRONMENT_VARIABLES[0];
export const OPENKODO_BASE_URL = "https://api.openkodo.ai/v1";

const OPENKODO_PUBLIC_MODELS_URL = "https://api.openkodo.ai/api/public/models";
const OPENKODO_MODEL_REQUEST_TIMEOUT_MS = 10_000;

interface OpenKodoPricing {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly highThreshold?: number;
  readonly highInput?: number;
  readonly highOutput?: number;
  readonly highCacheRead?: number;
  readonly highCacheWrite?: number;
}

interface OpenKodoModelDescriptor {
  readonly id: string;
  readonly name?: string;
  readonly family?: string;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
  readonly input?: readonly ModelInputModality[];
  readonly reasoning?: boolean;
  readonly efforts?: readonly string[];
  readonly pricing?: OpenKodoPricing;
}

interface OpenKodoCatalogModel extends OpenKodoModelDescriptor {
  readonly name: string;
  readonly contextWindow: number;
  readonly maxTokens: number;
  readonly input: readonly ModelInputModality[];
  readonly reasoning: boolean;
  readonly efforts: readonly string[];
  readonly pricing: OpenKodoPricing;
}

const OPENKODO_FALLBACK_MODELS: readonly OpenKodoCatalogModel[] = [
  {
    id: "claude-fable-5-2",
    name: "Claude Fable 5.2",
    family: "Claude",
    contextWindow: 1_000_000,
    maxTokens: 128_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high"],
    pricing: { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  },
  {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    family: "Claude",
    contextWindow: 1_000_000,
    maxTokens: 64_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high"],
    pricing: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  },
  {
    id: "claude-opus-5-5",
    name: "Claude Opus 5.5",
    family: "Claude",
    contextWindow: 1_000_000,
    maxTokens: 64_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high"],
    pricing: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  },
  {
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    family: "Claude",
    contextWindow: 1_000_000,
    maxTokens: 64_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high"],
    pricing: {
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite: 0.125,
      highThreshold: 100_000,
      highInput: 0.5,
      highOutput: 2.5,
      highCacheRead: 0.05,
      highCacheWrite: 0.625,
    },
  },
  {
    id: "deepseek-v4.1-flash-1017",
    name: "DeepSeek V4.1 Flash 1017",
    family: "DeepSeek",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["none", "low", "high", "max"],
    pricing: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
  },
  {
    id: "deepseek-v4.1-flash-1214",
    name: "DeepSeek V4.1 Flash 1214",
    family: "DeepSeek",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["none", "low", "high", "max"],
    pricing: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
  },
  {
    id: "deepseek-v4.1-flash-economy",
    name: "DeepSeek V4.1 Flash Eco",
    family: "DeepSeek",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["none", "low", "high", "max"],
    pricing: { input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 },
  },
  {
    id: "deepseek-v4-pro-0813",
    name: "DeepSeek V4 Pro 0813",
    family: "DeepSeek",
    contextWindow: 1_000_000,
    maxTokens: 131_072,
    input: ["text"],
    reasoning: true,
    efforts: ["none", "low", "high", "max"],
    pricing: { input: 0.66, output: 1.98, cacheRead: 0.022, cacheWrite: 0 },
  },
  {
    id: "gpt-6.2-sol",
    name: "GPT 6.2 Sol",
    family: "GPT",
    contextWindow: 1_052_672,
    maxTokens: 128_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    pricing: {
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
      highThreshold: 272_000,
      highInput: 4,
      highOutput: 15,
      highCacheRead: 0.2,
      highCacheWrite: 5,
    },
  },
  {
    id: "gpt-6.3-astra",
    name: "GPT 6.3 Astra",
    family: "GPT",
    contextWindow: 1_052_672,
    maxTokens: 128_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    pricing: {
      input: 8,
      output: 40,
      cacheRead: 0.4,
      cacheWrite: 10,
      highThreshold: 272_000,
      highInput: 16,
      highOutput: 60,
      highCacheRead: 0.8,
      highCacheWrite: 20,
    },
  },
  {
    id: "gpt-6.2-astra",
    name: "GPT 6.2 Astra",
    family: "GPT",
    contextWindow: 1_052_672,
    maxTokens: 128_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    pricing: {
      input: 8,
      output: 40,
      cacheRead: 0.4,
      cacheWrite: 10,
      highThreshold: 272_000,
      highInput: 16,
      highOutput: 60,
      highCacheRead: 0.8,
      highCacheWrite: 20,
    },
  },
  {
    id: "glm-5.3",
    name: "GLM-5.3",
    family: "GLM",
    contextWindow: 1_000_000,
    maxTokens: 131_072,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high"],
    pricing: { input: 1.4, output: 4.4, cacheRead: 0.26, cacheWrite: 0 },
  },
  {
    id: "MiniMax-M4",
    name: "MiniMax M4",
    family: "MiniMax",
    contextWindow: 1_000_000,
    maxTokens: 131_072,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high", "max"],
    pricing: { input: 0.8, output: 3.1, cacheRead: 0.05, cacheWrite: 0 },
  },
  {
    id: "glm-5.3-flash",
    name: "GLM-5.3 Flash",
    family: "GLM",
    contextWindow: 1_000_000,
    maxTokens: 131_072,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high"],
    pricing: { input: 0.15, output: 0.5, cacheRead: 0.03, cacheWrite: 0 },
  },
  {
    id: "hy4-flash",
    name: "Hunyuan 4 Flash",
    family: "Hunyuan",
    contextWindow: 1_000_000,
    maxTokens: 131_072,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high"],
    pricing: { input: 0.07, output: 0.281, cacheRead: 0.003, cacheWrite: 0 },
  },
  {
    id: "hy4",
    name: "Hunyuan 4",
    family: "Hunyuan",
    contextWindow: 1_000_000,
    maxTokens: 65_536,
    input: ["text"],
    reasoning: true,
    efforts: ["low", "medium", "high"],
    pricing: { input: 0.834, output: 2.501, cacheRead: 0.042, cacheWrite: 0 },
  },
  {
    id: "gpt-6.1-terra",
    name: "GPT 6.1 Terra",
    family: "GPT",
    contextWindow: 1_050_000,
    maxTokens: 128_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    pricing: {
      input: 1,
      output: 5,
      cacheRead: 0.05,
      cacheWrite: 1.25,
      highThreshold: 272_000,
      highInput: 2,
      highOutput: 7.5,
      highCacheRead: 0.1,
      highCacheWrite: 2.5,
    },
  },
  {
    id: "gpt-6-luna",
    name: "GPT 6 Luna",
    family: "GPT",
    contextWindow: 1_050_000,
    maxTokens: 128_000,
    input: ["text", "image"],
    reasoning: true,
    efforts: ["low", "medium", "high", "xhigh", "max"],
    pricing: {
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite: 0.125,
      highThreshold: 272_000,
      highInput: 0.2,
      highOutput: 0.75,
      highCacheRead: 0.02,
      highCacheWrite: 0.25,
    },
  },
];

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = [
    ...new Set(
      value.filter((item): item is string => typeof item === "string" && item.trim().length > 0),
    ),
  ];
  return items.length > 0 ? items : undefined;
}

function readModalities(value: unknown): readonly ModelInputModality[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.includes("image") ? ["text", "image"] : ["text"];
}

function parsePricing(value: Record<string, unknown>): OpenKodoPricing {
  const rate = (offpeak: unknown, standard: unknown): number => {
    const offpeakNumber = readNumber(offpeak);
    const selected =
      offpeakNumber !== undefined && offpeakNumber > 0 ? offpeakNumber : readNumber(standard);
    return selected === undefined ? 0 : selected / 1_000_000;
  };
  const highThreshold = readNumber(value.high_rate_threshold_tokens);
  const highInput = readNumber(value.high_input_price_micros_per_mtok);
  return {
    input: rate(value.offpeak_input_price_micros_per_mtok, value.input_price_micros_per_mtok),
    output: rate(value.offpeak_output_price_micros_per_mtok, value.output_price_micros_per_mtok),
    cacheRead: rate(
      value.offpeak_cached_input_price_micros_per_mtok,
      value.cached_input_price_micros_per_mtok,
    ),
    cacheWrite: rate(
      value.offpeak_cache_write_price_micros_per_mtok,
      value.cache_write_price_micros_per_mtok,
    ),
    ...(highThreshold !== undefined && highThreshold > 0 && highInput !== undefined && highInput > 0
      ? {
          highThreshold,
          highInput: highInput / 1_000_000,
          highOutput: (readNumber(value.high_output_price_micros_per_mtok) ?? 0) / 1_000_000,
          highCacheRead:
            (readNumber(value.high_cached_input_price_micros_per_mtok) ?? 0) / 1_000_000,
          highCacheWrite:
            (readNumber(value.high_cache_write_price_micros_per_mtok) ?? 0) / 1_000_000,
        }
      : {}),
  };
}

function parseModelDescriptor(value: unknown): OpenKodoModelDescriptor | undefined {
  if (!isRecord(value)) return undefined;
  const id = readString(value.code) ?? readString(value.id);
  if (!id) return undefined;
  const kind = readString(value.kind);
  if (kind !== undefined && kind !== "chat") return undefined;
  const reasoningRecord = isRecord(value.reasoning) ? value.reasoning : undefined;
  const efforts =
    readStringArray(reasoningRecord?.efforts) ?? readStringArray(value.reasoning_efforts);
  const reasoning =
    efforts !== undefined
      ? true
      : typeof reasoningRecord?.supported === "boolean"
        ? reasoningRecord.supported
        : value.reasoning === true
          ? true
          : undefined;
  const topProvider = isRecord(value.top_provider) ? value.top_provider : undefined;
  const architecture = isRecord(value.architecture) ? value.architecture : undefined;
  return {
    id,
    ...(readString(value.name) ? { name: readString(value.name) } : {}),
    ...((readNumber(value.context_length) ?? readNumber(topProvider?.context_length))
      ? {
          contextWindow:
            readNumber(value.context_length) ?? readNumber(topProvider?.context_length),
        }
      : {}),
    ...((readNumber(value.max_completion_tokens) ??
    readNumber(value.max_output_tokens) ??
    readNumber(topProvider?.max_completion_tokens))
      ? {
          maxTokens:
            readNumber(value.max_completion_tokens) ??
            readNumber(value.max_output_tokens) ??
            readNumber(topProvider?.max_completion_tokens),
        }
      : {}),
    ...(readModalities(architecture?.input_modalities)
      ? { input: readModalities(architecture?.input_modalities) }
      : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(efforts ? { efforts } : {}),
  };
}

function parsePublicCatalog(value: unknown): OpenKodoCatalogModel[] {
  if (!isRecord(value) || !Array.isArray(value.models)) {
    throw new Error("OpenKodo public model catalog response is invalid");
  }
  const models: OpenKodoCatalogModel[] = [];
  for (const item of value.models) {
    if (!isRecord(item)) continue;
    const kind = readString(item.kind);
    if (kind !== undefined && kind !== "chat") continue;
    if (item.is_active === false || item.coming_soon === true) continue;
    const id = readString(item.code) ?? readString(item.id);
    if (!id) continue;
    const descriptor = parseModelDescriptor(item);
    const capabilities = Array.isArray(item.capabilities) ? item.capabilities : [];
    const input =
      readModalities(
        isRecord(item.architecture) ? item.architecture.input_modalities : undefined,
      ) ?? (capabilities.includes("vision") ? ["text", "image"] : ["text"]);
    models.push({
      id,
      name: readString(item.name) ?? id,
      ...(readString(item.family) ? { family: readString(item.family) } : {}),
      contextWindow: readNumber(item.context_window) ?? 1_000_000,
      maxTokens: readNumber(item.max_output) ?? 131_072,
      input,
      reasoning:
        descriptor?.reasoning ??
        (readStringArray(item.reasoning_efforts) !== undefined ||
          (isRecord(item.reasoning) && item.reasoning.supported === true)),
      efforts:
        readStringArray(item.reasoning_efforts) ??
        readStringArray(isRecord(item.reasoning) ? item.reasoning.efforts : undefined) ??
        [],
      pricing: parsePricing(item),
    });
  }
  return models;
}

function parseAccountCatalog(value: unknown): OpenKodoModelDescriptor[] {
  if (!isRecord(value)) return [];
  const entries = Array.isArray(value.data)
    ? value.data
    : Array.isArray(value.models)
      ? value.models
      : [];
  const models: OpenKodoModelDescriptor[] = [];
  for (const entry of entries) {
    const parsed = parseModelDescriptor(entry);
    if (parsed) models.push(parsed);
  }
  return models;
}

function mergeCatalog(
  base: OpenKodoCatalogModel,
  descriptor: OpenKodoModelDescriptor | undefined,
): OpenKodoCatalogModel {
  if (!descriptor) return base;
  return {
    id: base.id,
    name: descriptor.name ?? base.name,
    ...((descriptor.family ?? base.family) ? { family: descriptor.family ?? base.family } : {}),
    contextWindow: descriptor.contextWindow ?? base.contextWindow,
    maxTokens: descriptor.maxTokens ?? base.maxTokens,
    input: descriptor.input ?? base.input,
    reasoning: descriptor.reasoning ?? base.reasoning,
    efforts: descriptor.efforts ?? base.efforts,
    pricing: base.pricing,
  };
}

function looksLikeChatDescriptor(descriptor: OpenKodoModelDescriptor): boolean {
  return (
    descriptor.maxTokens !== undefined ||
    descriptor.reasoning !== undefined ||
    descriptor.efforts !== undefined
  );
}

async function fetchJson(
  url: string,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    signal,
  });
  if (!response.ok) {
    throw new Error(`OpenKodo model catalog request failed (${response.status})`);
  }
  return response.json();
}

async function fetchOpenKodoCatalog(
  context: RefreshModelsContext,
): Promise<OpenKodoCatalogModel[]> {
  const apiKey = context.credential?.type === "api_key" ? context.credential.key : undefined;
  const signal = AbortSignal.any([
    context.signal,
    AbortSignal.timeout(OPENKODO_MODEL_REQUEST_TIMEOUT_MS),
  ]);
  const [publicResult, accountResult] = await Promise.allSettled([
    fetchJson(OPENKODO_PUBLIC_MODELS_URL, {}, signal),
    apiKey
      ? fetchJson(`${OPENKODO_BASE_URL}/models`, { Authorization: `Bearer ${apiKey}` }, signal)
      : Promise.resolve(undefined),
  ]);
  const publicModels =
    publicResult.status === "fulfilled" ? parsePublicCatalog(publicResult.value) : [];
  const accountModels =
    accountResult.status === "fulfilled" ? parseAccountCatalog(accountResult.value) : [];
  if (publicModels.length === 0 && accountModels.length === 0) {
    const errors = [publicResult, accountResult]
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map((result) =>
        result.reason instanceof Error ? result.reason.message : String(result.reason),
      );
    throw new Error(
      `OpenKodo model catalog was empty or unavailable${errors.length > 0 ? `: ${errors.join("; ")}` : ""}`,
    );
  }
  const descriptorsById = new Map(accountModels.map((model) => [model.id, model]));
  const merged = new Map<string, OpenKodoCatalogModel>();
  for (const model of publicModels) {
    merged.set(model.id, mergeCatalog(model, descriptorsById.get(model.id)));
  }
  for (const descriptor of accountModels) {
    if (merged.has(descriptor.id) || !looksLikeChatDescriptor(descriptor)) continue;
    merged.set(descriptor.id, {
      id: descriptor.id,
      name: descriptor.name ?? descriptor.id,
      ...(descriptor.family ? { family: descriptor.family } : {}),
      contextWindow: descriptor.contextWindow ?? 1_000_000,
      maxTokens: descriptor.maxTokens ?? 131_072,
      input: descriptor.input ?? ["text"],
      reasoning: descriptor.reasoning ?? false,
      efforts: descriptor.efforts ?? [],
      pricing: descriptor.pricing ?? {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
      },
    });
  }
  return [...merged.values()];
}

function buildThinkingLevelMap(efforts: readonly string[]): ThinkingLevelMap | undefined {
  if (efforts.length === 0) return undefined;
  const available = new Set(efforts);
  const map: ThinkingLevelMap = {
    ...(available.has("none") ? { off: "none" } : {}),
    minimal: available.has("minimal") ? "minimal" : null,
    low: available.has("low") ? "low" : null,
    medium: available.has("medium") ? "medium" : null,
    high: available.has("high") ? "high" : null,
    xhigh: available.has("xhigh") ? "xhigh" : null,
    max: available.has("max") ? "max" : null,
  };
  return map;
}

function buildModelCost(pricing: OpenKodoPricing): ModelCost {
  const base: ModelCost = {
    input: pricing.input,
    output: pricing.output,
    cacheRead: pricing.cacheRead,
    cacheWrite: pricing.cacheWrite,
  };
  if (pricing.highThreshold === undefined || pricing.highThreshold <= 0) {
    return base;
  }
  return {
    ...base,
    tiers: [
      {
        inputTokensAbove: pricing.highThreshold,
        input: pricing.highInput ?? pricing.input,
        output: pricing.highOutput ?? pricing.output,
        cacheRead: pricing.highCacheRead ?? pricing.cacheRead,
        cacheWrite: pricing.highCacheWrite ?? pricing.cacheWrite,
      },
    ],
  };
}

function toOpenKodoModel(entry: OpenKodoCatalogModel): Model<"openai-completions"> {
  const thinkingLevelMap = entry.reasoning ? buildThinkingLevelMap(entry.efforts) : undefined;
  const hasOffEffort = entry.efforts.includes("none");
  return {
    id: entry.id,
    name: entry.name,
    api: "openai-completions",
    provider: OPENKODO_PROVIDER_ID,
    baseUrl: OPENKODO_BASE_URL,
    reasoning: entry.reasoning,
    ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
    ...(entry.reasoning && !hasOffEffort
      ? { samplingParamsByThinkingLevel: { off: { thinking: { type: "disabled" } } } }
      : {}),
    input: [...entry.input],
    cost: buildModelCost(entry.pricing),
    contextWindow: entry.contextWindow,
    maxTokens: entry.maxTokens,
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: true,
      maxTokensField: "max_tokens",
      ...(entry.family === "DeepSeek" ? { requiresReasoningContentOnAssistantMessages: true } : {}),
    },
  };
}

export function createOpenKodoProvider(): Provider {
  return createProvider({
    id: OPENKODO_PROVIDER_ID,
    name: "OpenKodo",
    baseUrl: OPENKODO_BASE_URL,
    auth: {
      apiKey: envApiKeyAuth("OpenKodo API key", OPENKODO_ENVIRONMENT_VARIABLES),
    },
    models: OPENKODO_FALLBACK_MODELS.map((model) => toOpenKodoModel(model)),
    api: openAICompletionsApi(),
    fetchModels: async (context) =>
      (await fetchOpenKodoCatalog(context)).map((model) => toOpenKodoModel(model)),
  });
}
