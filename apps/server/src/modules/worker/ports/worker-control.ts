import type { WorkerInfo, WorkerScope, WorkerStartInput } from "../domain/worker";

export interface WorkerControl {
  start(input: WorkerStartInput): Promise<string>;
  send(scope: WorkerScope, workerId: string, message: string): Promise<boolean>;
  close(scope: WorkerScope, workerId: string): Promise<boolean>;
  list(scope: WorkerScope): readonly WorkerInfo[];
  scopeOf(workerId: string): WorkerScope | undefined;
}
