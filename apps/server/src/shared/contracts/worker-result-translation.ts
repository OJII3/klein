export const WORKER_RESULT_TRANSLATION_CUSTOM_TYPE = "klein-worker-result-translation";

export interface WorkerResultTranslation {
  readonly workerId: string;
  readonly originalText: string;
  readonly translatedText: string;
  readonly model: { readonly provider: string; readonly modelId: string };
  /** Why: Initiative results reuse the worker translation pipeline but need their own card label. */
  readonly source?: "initiative";
}
