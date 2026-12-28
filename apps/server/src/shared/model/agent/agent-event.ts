import type { WorkerResultTranslation } from "@shared/model/worker/worker-result-translation";

export type AgentEventContent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

export interface AgentEvent {
  readonly id: string;
  /** Format: ISO 8601 occurrence time including a timezone, retaining the original precision. */
  readonly occurredAt: string;
  readonly type: string;
  readonly source: string;
  readonly content: readonly AgentEventContent[];
  readonly workerResultTranslation?: WorkerResultTranslation;
}
