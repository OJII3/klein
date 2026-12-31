import type { WorkerResult } from "@modules/worker";

import type { InitiativeWorkerResult } from "../ports/initiative-operations";

export interface InitiativeWorkerResultHandler {
  handleWorkerResult(result: WorkerResult): Promise<InitiativeWorkerResult | undefined>;
  markResultDelivered(goalId: string): Promise<void>;
}
