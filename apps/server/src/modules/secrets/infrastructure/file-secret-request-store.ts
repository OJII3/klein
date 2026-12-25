import { Type } from "typebox";

import { parseAccessScope } from "@shared/kernel/access";
import { JsonFileStore } from "@shared/io/json-file-store";

import {
  SECRET_ENVIRONMENT_ALIAS_PATTERN,
  SECRET_FIELD_KEY_PATTERN,
  SECRET_SERVICE_PATTERN,
} from "../domain/secret";
import type { SecretRequest } from "../domain/secret-request";
import type { SecretRequestStore } from "../ports/secret-request-store";

const fieldSchema = Type.Object(
  {
    key: Type.String({ minLength: 1, maxLength: 32, pattern: SECRET_FIELD_KEY_PATTERN.source }),
    label: Type.String({ minLength: 1, maxLength: 45 }),
    env: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 64,
        pattern: SECRET_ENVIRONMENT_ALIAS_PATTERN.source,
      }),
    ),
  },
  { additionalProperties: false },
);

const requestSchema = Type.Object(
  {
    requestId: Type.String({ minLength: 1 }),
    userId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
    accessScope: Type.String({ pattern: "^(owner|user):" }),
    workerId: Type.String({ minLength: 1 }),
    service: Type.String({ minLength: 1, pattern: SECRET_SERVICE_PATTERN.source }),
    label: Type.String({ minLength: 1 }),
    reason: Type.String({ minLength: 1 }),
    fields: Type.Array(fieldSchema, { minItems: 1, maxItems: 5 }),
    allowedCommands: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 10 }),
    ),
    createdAt: Type.String({ minLength: 1 }),
    expiresAt: Type.String({ minLength: 1 }),
    dmChannelId: Type.Optional(Type.String({ minLength: 1 })),
    dmMessageId: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);

const fileSchema = Type.Object(
  { requests: Type.Array(requestSchema) },
  { additionalProperties: false },
);

/** Security: A single owner-only file of pending requests; it never contains a secret value. */
export class FileSecretRequestStore implements SecretRequestStore {
  private readonly store: JsonFileStore<Map<string, SecretRequest>, typeof fileSchema>;

  constructor(filePath: string) {
    this.store = new JsonFileStore<Map<string, SecretRequest>, typeof fileSchema>({
      path: filePath,
      schema: fileSchema,
      label: "Secret requests",
      initial: () => new Map(),
      parse: (value) => {
        const requests = value.requests.flatMap((request) => {
          const accessScope = parseAccessScope(request.accessScope);
          return accessScope
            ? [{ ...request, accessScope, allowedCommands: request.allowedCommands ?? [] }]
            : [];
        });
        return new Map(requests.map((request) => [request.requestId, request]));
      },
      serialize: (requests) => ({ requests: [...requests.values()] }),
      writeOptions: { mode: 0o600, directoryMode: 0o700 },
    });
  }

  async load(): Promise<void> {
    await this.store.load();
  }

  list(): readonly SecretRequest[] {
    return [...this.store.getState().values()];
  }

  async save(request: SecretRequest): Promise<void> {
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
