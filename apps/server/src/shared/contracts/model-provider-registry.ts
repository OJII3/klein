export const GOOGLE_PROVIDER_ID = "google";
export const OPENCODE_PROVIDER_ID = "opencode";
export const OPENCODE_GO_PROVIDER_ID = "opencode-go";
export const OPENKODO_PROVIDER_ID = "openkodo";
export const FIREWORKS_NEXUS_PROVIDER_ID = "fireworks-nexus";

export const OPENCODE_ENVIRONMENT_VARIABLES = Object.freeze(["OPENCODE_API_KEY"] as const);
export const OPENKODO_ENVIRONMENT_VARIABLES = Object.freeze([
  "OPENKODO_API_KEY",
  "OPENKODO_KEY",
] as const);
export const FIREWORKS_NEXUS_ENVIRONMENT_VARIABLES = Object.freeze([
  "FIREWORKS_NEXUS_API_KEY",
  "FIREWORKS_API_KEY",
] as const);

export type ModelProviderRuntimeAuthTiming = "before-model-resolution" | "after-model-resolution";

export type ModelProviderAuth =
  | {
      readonly kind: "runtime";
      readonly timing: ModelProviderRuntimeAuthTiming;
      readonly missingMessage?: string;
    }
  | {
      readonly kind: "environment";
      readonly environmentVariables: readonly string[];
      readonly missingMessage: string;
    };

export type ModelProviderUsage =
  | { readonly kind: "none" }
  | { readonly kind: "estimated"; readonly monthlyBudgetUsd: number }
  | { readonly kind: "opencode-go" }
  | { readonly kind: "openkodo" };

export interface ModelProviderDescriptor {
  readonly id: string;
  readonly auth: ModelProviderAuth;
  readonly usage: ModelProviderUsage;
  readonly sessionHeader?: string;
}

const OPENCODE_SESSION_HEADER = "x-opencode-session";

function freezeAuth(auth: ModelProviderAuth): ModelProviderAuth {
  return Object.freeze(auth);
}

function freezeUsage(usage: ModelProviderUsage): ModelProviderUsage {
  return Object.freeze(usage);
}

function freezeDescriptor(descriptor: ModelProviderDescriptor): ModelProviderDescriptor {
  return Object.freeze({
    ...descriptor,
    auth: freezeAuth(descriptor.auth),
    usage: freezeUsage(descriptor.usage),
  });
}

const MODEL_PROVIDER_DESCRIPTORS: readonly ModelProviderDescriptor[] = Object.freeze([
  freezeDescriptor({
    id: GOOGLE_PROVIDER_ID,
    auth: {
      kind: "runtime",
      timing: "before-model-resolution",
      // Why: report a missing Gemini key before catalog resolution can fail first.
      missingMessage: "GEMINI_API_KEY is required",
    },
    usage: { kind: "estimated", monthlyBudgetUsd: 10 },
  }),
  freezeDescriptor({
    id: OPENCODE_PROVIDER_ID,
    auth: { kind: "runtime", timing: "after-model-resolution" },
    usage: { kind: "none" },
    sessionHeader: OPENCODE_SESSION_HEADER,
  }),
  freezeDescriptor({
    id: OPENCODE_GO_PROVIDER_ID,
    auth: {
      kind: "environment",
      environmentVariables: OPENCODE_ENVIRONMENT_VARIABLES,
      missingMessage: "OPENCODE_API_KEY is required",
    },
    usage: { kind: "opencode-go" },
    sessionHeader: OPENCODE_SESSION_HEADER,
  }),
  freezeDescriptor({
    id: OPENKODO_PROVIDER_ID,
    auth: {
      kind: "environment",
      environmentVariables: OPENKODO_ENVIRONMENT_VARIABLES,
      missingMessage: "OPENKODO_API_KEY is required",
    },
    usage: { kind: "openkodo" },
  }),
  freezeDescriptor({
    id: FIREWORKS_NEXUS_PROVIDER_ID,
    auth: {
      kind: "environment",
      environmentVariables: FIREWORKS_NEXUS_ENVIRONMENT_VARIABLES,
      missingMessage: "FIREWORKS_NEXUS_API_KEY or FIREWORKS_API_KEY is required",
    },
    usage: { kind: "none" },
  }),
]);

const MODEL_PROVIDER_DESCRIPTORS_BY_ID = new Map(
  MODEL_PROVIDER_DESCRIPTORS.map((descriptor) => [descriptor.id, descriptor]),
);

const DEFAULT_MODEL_PROVIDER_DESCRIPTOR: Omit<ModelProviderDescriptor, "id"> = Object.freeze({
  auth: freezeAuth({ kind: "runtime", timing: "after-model-resolution" }),
  // Why: local and third-party OpenAI-compatible providers expose no usage limit.
  usage: freezeUsage({ kind: "none" }),
});

export function getModelProviderDescriptor(providerId: string): ModelProviderDescriptor {
  const descriptor = MODEL_PROVIDER_DESCRIPTORS_BY_ID.get(providerId);
  if (descriptor) return descriptor;
  return Object.freeze({
    ...DEFAULT_MODEL_PROVIDER_DESCRIPTOR,
    id: providerId,
  });
}

export function listModelProviderDescriptors(): readonly ModelProviderDescriptor[] {
  return MODEL_PROVIDER_DESCRIPTORS;
}
