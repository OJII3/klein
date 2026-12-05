import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import {
  DEFAULT_WORKER_RESULT_TRANSLATE_FORM,
  DEFAULT_WORKER_RESULT_TRANSLATE_LANGUAGE,
  type WorkerResultTranslateForm,
  type WorkerResultTranslateRequest,
  type WorkerResultTranslateResult,
  type WorkerResultTranslator,
} from "@agents/core/worker-result-translator";

export const DEFAULT_WORKER_RESULT_TRANSLATE_TIMEOUT_MS = 10_000;
export const MAX_WORKER_RESULT_TRANSLATE_TOKENS = 8_192;

export function buildPlamoTranslateSystemPrompt(options: {
  readonly targetLanguage: string;
  readonly form?: WorkerResultTranslateForm;
}): string {
  const lines = ["[plamo-translate]", `target_lang=${options.targetLanguage}`];
  if (options.targetLanguage === "ja" && options.form) {
    lines.push(`form=${options.form}`);
  }
  return lines.join("\n");
}

export interface PiWorkerResultTranslatorOptions {
  readonly targetLanguage?: string;
  readonly form?: WorkerResultTranslateForm;
  readonly timeoutMs?: number;
}

export class PiWorkerResultTranslator implements WorkerResultTranslator {
  private readonly targetLanguage: string;
  private readonly form: WorkerResultTranslateForm;
  private readonly timeoutMs: number;

  constructor(
    private readonly modelRuntime: Pick<ModelRuntime, "completeSimple">,
    private readonly model: Model<Api>,
    options: PiWorkerResultTranslatorOptions = {},
  ) {
    this.targetLanguage = options.targetLanguage ?? DEFAULT_WORKER_RESULT_TRANSLATE_LANGUAGE;
    this.form = options.form ?? DEFAULT_WORKER_RESULT_TRANSLATE_FORM;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_WORKER_RESULT_TRANSLATE_TIMEOUT_MS;
  }

  async translate(request: WorkerResultTranslateRequest): Promise<WorkerResultTranslateResult> {
    /** Protocol: PLaMo 3 Translate's chat_template.jinja reads [plamo-translate] from the system role, while pi-ai sends developer when model.reasoning is true. */
    const model: Model<Api> = this.model.reasoning
      ? { ...this.model, reasoning: false }
      : this.model;
    const maxTokens =
      model.maxTokens > 0
        ? Math.min(model.maxTokens, MAX_WORKER_RESULT_TRANSLATE_TOKENS)
        : MAX_WORKER_RESULT_TRANSLATE_TOKENS;

    const response = await this.modelRuntime.completeSimple(
      model,
      {
        systemPrompt: buildPlamoTranslateSystemPrompt({
          targetLanguage: this.targetLanguage,
          form: this.form,
        }),
        messages: [
          {
            role: "user",
            content: request.text,
            timestamp: Date.now(),
          },
        ],
      },
      {
        maxTokens,
        temperature: 0,
        signal: AbortSignal.timeout(this.timeoutMs),
        cacheRetention: "none",
      },
    );
    if (response.stopReason !== "stop") {
      throw new Error(
        `${response.errorMessage ?? "Worker result translation did not complete"} ` +
          `(stop reason: ${response.stopReason})`,
      );
    }

    const text = extractText(response);
    if (!text) {
      throw new Error("Worker result translation returned no text");
    }

    return {
      text,
      model: { provider: this.model.provider, modelId: this.model.id },
      ...(response.usage ? { usage: response.usage } : {}),
    };
  }
}

function extractText(response: AssistantMessage): string {
  return response.content
    .filter((content) => content.type === "text")
    .map((content) => content.text)
    .join("\n")
    .trim();
}
