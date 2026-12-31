export const WORKER_RESULT_TRANSLATION_CUSTOM_TYPE = "klein-worker-result-translation";

export interface WorkerResultTranslation {
  readonly workerId: string;
  readonly originalText: string;
  readonly translatedText: string;
  readonly model: { readonly provider: string; readonly modelId: string };
  readonly source?: "initiative";
}
