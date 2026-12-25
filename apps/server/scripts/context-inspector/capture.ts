import { copyFile } from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  createAssistantMessageEventStream,
  fauxAssistantMessage,
  getCurrentSystemPrompt,
  getCurrentTools,
  type Api,
  type AssistantMessageEventStream,
  type Model,
  type ModelsSimpleStreamOptions,
  type SystemMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { ModelRuntime, type ExtensionFactory } from "@earendil-works/pi-coding-agent";

import { resolveConfiguredModel } from "@runtime/pi/pi-agent-runtime";

import { cloneJsonPayload } from "./json-helpers";
import { summarizeAgentMessage } from "./token-analysis";
import type {
  AgentMessage,
  CapturedAgentMessageEntry,
  CapturedLlmRequest,
} from "./context-inspector-types";

class PayloadCaptureShortCircuit extends Error {
  constructor() {
    super("Captured provider payload before network dispatch");
    this.name = "PayloadCaptureShortCircuit";
  }
}

export async function createOfflineContextCapture(options: {
  readonly runtimeAgentDir?: string;
  readonly captureProviderPayload: boolean;
}): Promise<{
  readonly modelRuntime: ModelRuntime;
  readonly captureExtension: ExtensionFactory;
  readonly requests: CapturedLlmRequest[];
  setNextLabel(label: string | undefined): void;
  dispose(): void;
}> {
  const tempRoot = mkdtempSync(join(tmpdir(), "klein-offline-capture-"));
  const modelsPath = join(tempRoot, "models.json");
  const modelsStorePath = join(tempRoot, "models-store.json");

  if (options.runtimeAgentDir) {
    const resolvedDir = resolve(options.runtimeAgentDir);
    await copyIfExists(join(resolvedDir, "models.json"), modelsPath);
    await copyIfExists(join(resolvedDir, "models-store.json"), modelsStorePath);
  }

  const modelRuntime = await ModelRuntime.create({
    authPath: join(tempRoot, "auth.json"),
    modelsPath,
    modelsStorePath,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  for (const provider of ["opencode-go", "opencode", "google", "anthropic", "openai"]) {
    await modelRuntime.setRuntimeApiKey(provider, "inspect-dummy-key");
  }

  const requests: CapturedLlmRequest[] = [];
  let latestContextWithSystem: CapturedAgentMessageEntry[] = [];
  let nextLabel: string | undefined;

  const captureExtension: ExtensionFactory = (pi) => {
    pi.on("context_with_system", (event: { messages: AgentMessage[] }) => {
      latestContextWithSystem = event.messages.map((message, index) =>
        summarizeAgentMessage(message, index),
      );
    });
  };

  const origStreamSimple = modelRuntime.streamSimple.bind(modelRuntime);
  modelRuntime.streamSimple = (
    model: Model<Api>,
    context: TranscriptContext,
    streamOptions?: ModelsSimpleStreamOptions,
  ): AssistantMessageEventStream => {
    const outer = createAssistantMessageEventStream();
    const capturedContextWithSystem = structuredClone(latestContextWithSystem);
    const capturedTranscriptMessages = structuredClone(context.messages);
    const capturedTools = structuredClone(getCurrentTools(context.messages));
    const systemPrompt = getCurrentSystemPrompt(context.messages);
    const systemMessages = structuredClone(
      context.messages.filter((message): message is SystemMessage => message.role === "system"),
    );
    const label = nextLabel;
    nextLabel = undefined;

    void (async () => {
      let providerPayload: unknown;
      if (options.captureProviderPayload && model.provider !== "faux") {
        await modelRuntime.setRuntimeApiKey(model.provider, "inspect-dummy-key");
        providerPayload = await captureBuiltProviderPayload(
          origStreamSimple,
          model,
          context,
          streamOptions,
        );
      }

      requests.push({
        index: requests.length,
        ...(label ? { label } : {}),
        model: {
          provider: model.provider,
          id: model.id,
          api: model.api,
        },
        systemPrompt,
        systemMessages,
        tools: capturedTools,
        contextWithSystem: capturedContextWithSystem,
        transcriptMessages: capturedTranscriptMessages,
        providerPayload,
      });

      // Why: Offline capture returns a single response; an aborted outcome keeps the conversation turn protocol from recovering and making a second request.
      const stopMessage = fauxAssistantMessage("(inspection complete)", {
        stopReason: "aborted",
      });
      outer.push({ type: "done", reason: "stop", message: stopMessage });
      outer.end(stopMessage);
    })();

    return outer;
  };

  return {
    modelRuntime,
    captureExtension,
    requests,
    setNextLabel(label) {
      nextLabel = label;
    },
    dispose() {
      rmSync(tempRoot, { recursive: true, force: true });
    },
  };
}

export function attachLiveRequestCapture(modelRuntime: ModelRuntime): {
  readonly modelRuntime: ModelRuntime;
  readonly captureExtension: ExtensionFactory;
  readonly requests: CapturedLlmRequest[];
  setNextLabel(label: string | undefined): void;
} {
  const requests: CapturedLlmRequest[] = [];
  let latestContextWithSystem: CapturedAgentMessageEntry[] = [];
  let nextLabel: string | undefined;

  const captureExtension: ExtensionFactory = (pi) => {
    pi.on("context_with_system", (event: { messages: AgentMessage[] }) => {
      latestContextWithSystem = event.messages.map((message, index) =>
        summarizeAgentMessage(message, index),
      );
    });
  };

  const origStreamSimple = modelRuntime.streamSimple.bind(modelRuntime);
  modelRuntime.streamSimple = (
    model: Model<Api>,
    context: TranscriptContext,
    streamOptions?: ModelsSimpleStreamOptions,
  ): AssistantMessageEventStream => {
    const capturedContextWithSystem = structuredClone(latestContextWithSystem);
    const capturedTranscriptMessages = structuredClone(context.messages);
    const capturedTools = structuredClone(getCurrentTools(context.messages));
    const systemPrompt = getCurrentSystemPrompt(context.messages);
    const systemMessages = structuredClone(
      context.messages.filter((message): message is SystemMessage => message.role === "system"),
    );
    const label = nextLabel;
    nextLabel = undefined;
    const origOnPayload = streamOptions?.onPayload;

    let recorded = false;
    const record = (providerPayload: unknown): void => {
      if (recorded) return;
      recorded = true;
      requests.push({
        index: requests.length,
        ...(label ? { label } : {}),
        model: {
          provider: model.provider,
          id: model.id,
          api: model.api,
        },
        systemPrompt,
        systemMessages,
        tools: capturedTools,
        contextWithSystem: capturedContextWithSystem,
        transcriptMessages: capturedTranscriptMessages,
        providerPayload,
      });
    };

    const stream = origStreamSimple(model, context, {
      ...streamOptions,
      onPayload: async (payload, payloadModel) => {
        const transformed = origOnPayload ? await origOnPayload(payload, payloadModel) : undefined;
        record(cloneJsonPayload(transformed ?? payload));
        return transformed;
      },
    });
    void stream.result().then(
      () => record(undefined),
      () => record(undefined),
    );
    return stream;
  };

  return {
    modelRuntime,
    captureExtension,
    requests,
    setNextLabel(label) {
      nextLabel = label;
    },
  };
}

async function captureBuiltProviderPayload(
  origStreamSimple: ModelRuntime["streamSimple"],
  model: Model<Api>,
  context: TranscriptContext,
  streamOptions?: ModelsSimpleStreamOptions,
): Promise<unknown> {
  let capturedPayload: unknown;
  let captured = false;
  const origOnPayload = streamOptions?.onPayload;

  const probeStream = origStreamSimple(model, context, {
    ...streamOptions,
    apiKey: streamOptions?.apiKey ?? "inspect-dummy-key",
    maxRetries: 0,
    onPayload: async (payload, payloadModel) => {
      const transformed = origOnPayload ? await origOnPayload(payload, payloadModel) : undefined;
      capturedPayload = cloneJsonPayload(transformed ?? payload);
      captured = true;
      throw new PayloadCaptureShortCircuit();
    },
  });

  for await (const event of probeStream) {
    if (event.type === "error" && !captured) {
      return undefined;
    }
  }

  return capturedPayload;
}

export function resolveSafeOfflineModel(
  provider: string,
  modelId: string,
  runtime: ModelRuntime,
): Model<Api> {
  try {
    return resolveConfiguredModel(provider, modelId, runtime);
  } catch {
    if (provider === "google") {
      return resolveConfiguredModel("google", "gemini-2.5-flash", runtime);
    }
    return resolveConfiguredModel("opencode-go", "deepseek-v4.1-flash", runtime);
  }
}

async function copyIfExists(src: string, dest: string): Promise<void> {
  try {
    await copyFile(src, dest);
  } catch {}
}
