import type { Usage } from "@earendil-works/pi-ai";

export type WorkerResultTranslateForm = "plain" | "polite";

export const DEFAULT_WORKER_RESULT_TRANSLATE_LANGUAGE = "ja";
export const DEFAULT_WORKER_RESULT_TRANSLATE_FORM: WorkerResultTranslateForm = "plain";

export interface WorkerResultTranslateRequest {
  readonly workerId: string;
  readonly text: string;
}

export interface WorkerResultTranslateResult {
  readonly text: string;
  readonly model: { readonly provider: string; readonly modelId: string };
  readonly usage?: Usage;
}

export interface WorkerResultTranslator {
  translate(request: WorkerResultTranslateRequest): Promise<WorkerResultTranslateResult>;
}

export function shouldTranslateWorkerResultText(
  text: string,
  targetLanguage: string = DEFAULT_WORKER_RESULT_TRANSLATE_LANGUAGE,
): boolean {
  if (text.trim().length === 0 || text === "(no text returned)") {
    return false;
  }

  const stripped = text
    .replaceAll(/```[\s\S]*?```/gu, " ")
    .replaceAll(/`[^`]*`/gu, " ")
    .replaceAll(/https?:\/\/\S+/gu, " ");
  if (stripped.trim().length === 0) {
    return false;
  }

  if (targetLanguage === "ja") {
    if (!/[A-Za-z]/u.test(stripped)) {
      return false;
    }
    const hasKana = /[\u3040-\u30ff]/u.test(stripped);
    const hasEnglishProse = /[A-Za-z]{2,}(?:\s+[A-Za-z]{2,}){2,}/u.test(stripped);
    if (hasKana && !hasEnglishProse) {
      return false;
    }
  }

  return true;
}
