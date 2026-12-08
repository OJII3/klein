import type { AuthRequest } from "../domain/auth-request";

/** Why: prompts survive a restart, so a mid-flight auth step is not silently lost. */
export interface AuthRequestStore {
  load(): Promise<void>;
  list(): readonly AuthRequest[];
  save(request: AuthRequest): Promise<void>;
  remove(requestId: string): Promise<void>;
}
