import type { Logger } from "pino";

import type { WorkerResult } from "@shared/contracts/worker-control";
import type { WorkerResultTranslation } from "@shared/contracts/worker-result-translation";
import {
  DEFAULT_WORKER_RESULT_TRANSLATE_LANGUAGE,
  shouldTranslateWorkerResultText,
  type WorkerResultTranslator,
} from "@agents/core/worker-result-translator";
import type { InitiativeGoalResult } from "@modules/initiative/ports/initiative-operations";

export interface WorkerResultTranslationDependencies {
  readonly translator?: WorkerResultTranslator;
  readonly targetLanguage?: string;
  readonly logger: Logger;
}

export class WorkerResultTranslationService {
  constructor(private readonly deps: WorkerResultTranslationDependencies) {}

  async translateWorkerResult(
    result: WorkerResult,
    options: { readonly isReminder: boolean },
  ): Promise<{ readonly result: WorkerResult; readonly translation?: WorkerResultTranslation }> {
    if (
      !this.deps.translator ||
      result.status !== "completed" ||
      options.isReminder ||
      result.workerId.startsWith("reminder:")
    ) {
      return { result };
    }

    const translated = await this.translateResultText(result.workerId, result.text, "worker");
    if (!translated.translation) {
      return { result };
    }
    return {
      result: { ...result, text: translated.text },
      translation: translated.translation,
    };
  }

  async translateInitiativeResult(result: InitiativeGoalResult): Promise<{
    readonly result: InitiativeGoalResult;
    readonly translation?: WorkerResultTranslation;
  }> {
    if (result.failed) {
      return { result };
    }

    const translated = await this.translateResultText(
      `initiative:${result.goal.id}`,
      result.resultText,
      "initiative",
    );
    if (!translated.translation) {
      return { result };
    }
    return {
      result: { ...result, resultText: translated.text },
      translation: translated.translation,
    };
  }

  private async translateResultText(
    id: string,
    text: string,
    source: "worker" | "initiative",
  ): Promise<{ readonly text: string; readonly translation?: WorkerResultTranslation }> {
    const translator = this.deps.translator;
    if (!translator) return { text };

    const targetLanguage = this.deps.targetLanguage ?? DEFAULT_WORKER_RESULT_TRANSLATE_LANGUAGE;
    if (!shouldTranslateWorkerResultText(text, targetLanguage)) {
      return { text };
    }

    const startedAt = Date.now();
    const label = source === "initiative" ? "initiative result" : "worker result";
    try {
      const translated = await translator.translate({ workerId: id, text });
      this.deps.logger.info(
        {
          event: `${source}_result_translated`,
          ...(source === "initiative"
            ? { goalId: id.slice("initiative:".length) }
            : { workerId: id }),
          provider: translated.model.provider,
          modelId: translated.model.modelId,
          durationMs: Date.now() - startedAt,
          ...(translated.usage ? { usage: translated.usage } : {}),
        },
        `Translated ${label}`,
      );
      return {
        text: translated.text,
        translation: {
          workerId: id,
          originalText: text,
          translatedText: translated.text,
          model: translated.model,
          ...(source === "initiative" ? { source } : {}),
        },
      };
    } catch (error) {
      this.deps.logger.warn(
        {
          err: error,
          event: `${source}_result_translate_failed`,
          ...(source === "initiative"
            ? { goalId: id.slice("initiative:".length) }
            : { workerId: id }),
          durationMs: Date.now() - startedAt,
        },
        `Failed to translate ${label}; delivering original text`,
      );
      return { text };
    }
  }
}
