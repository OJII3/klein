import type { SecretRequest } from "../domain/secret-request";

export interface SecretRequestStore {
  load(): Promise<void>;
  list(): readonly SecretRequest[];
  save(request: SecretRequest): Promise<void>;
  remove(requestId: string): Promise<void>;
}
