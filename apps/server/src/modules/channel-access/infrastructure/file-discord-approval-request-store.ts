import { Type, type TSchema } from "typebox";
import { Check } from "typebox/value";

import { JsonFileStore } from "@shared/io/json-file-store";

import type { DiscordApprovalRequest } from "../domain/discord-approval-request";
import type { DiscordApprovalRequestStore } from "../ports/discord-approval-request-store";

export class FileDiscordApprovalRequestStore<
  R extends DiscordApprovalRequest,
> implements DiscordApprovalRequestStore<R> {
  private readonly store: JsonFileStore<Map<string, R>>;

  constructor(filePath: string, requestSchema: TSchema, label: string) {
    const fileSchema = Type.Object(
      { requests: Type.Optional(Type.Array(requestSchema)) },
      { additionalProperties: false },
    );
    this.store = new JsonFileStore<Map<string, R>>({
      path: filePath,
      schema: fileSchema,
      label,
      initial: () => new Map(),
      parse: (value) => {
        const requests = readRequests<R>(value, requestSchema);
        return new Map(requests.map((request) => [request.requestId, request]));
      },
      serialize: (requests) => ({ requests: [...requests.values()] }),
    });
  }

  async load(): Promise<void> {
    await this.store.load();
  }

  list(): readonly R[] {
    return [...this.store.getState().values()];
  }

  async save(request: R): Promise<void> {
    await this.store.update((requests) => {
      requests.set(request.requestId, request);
    });
  }

  async remove(requestId: string): Promise<void> {
    if (!this.store.getState().has(requestId)) return;
    await this.store.update((requests) => {
      requests.delete(requestId);
    });
  }
}

function readRequests<R extends DiscordApprovalRequest>(value: unknown, schema: TSchema): R[] {
  if (typeof value !== "object" || value === null || !("requests" in value)) return [];
  const requests = value.requests;
  if (!Array.isArray(requests)) return [];
  return requests.filter((request): request is R => Check(schema, request));
}
