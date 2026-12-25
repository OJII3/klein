import { Type } from "typebox";

import { parseAccessScope } from "@shared/kernel/access";
import { JsonFileStore } from "@shared/io/json-file-store";

import {
  AUTH_REQUEST_CODE_MAX_LENGTH,
  AUTH_REQUEST_SERVICE_PATTERN,
  AUTH_REQUEST_URL_MAX_LENGTH,
  AUTH_REQUEST_VERIFY_MAX_LENGTH,
} from "../domain/auth-request";
import type { AuthRequest } from "../domain/auth-request";
import type { AuthRequestStore } from "../ports/auth-request-store";

const requestSchema = Type.Object(
  {
    requestId: Type.String({ minLength: 1 }),
    userId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
    accessScope: Type.String({ pattern: "^(owner|user):" }),
    workerId: Type.String({ minLength: 1 }),
    service: Type.String({ minLength: 1, pattern: AUTH_REQUEST_SERVICE_PATTERN.source }),
    label: Type.String({ minLength: 1 }),
    reason: Type.String({ minLength: 1 }),
    url: Type.String({ minLength: 1, maxLength: AUTH_REQUEST_URL_MAX_LENGTH }),
    code: Type.Optional(Type.String({ minLength: 1, maxLength: AUTH_REQUEST_CODE_MAX_LENGTH })),
    verify: Type.Optional(Type.String({ minLength: 1, maxLength: AUTH_REQUEST_VERIFY_MAX_LENGTH })),
    createdAt: Type.String({ minLength: 1 }),
    expiresAt: Type.String({ minLength: 1 }),
    awaitingVerificationApproval: Type.Optional(Type.Boolean()),
    dmChannelId: Type.Optional(Type.String({ minLength: 1 })),
    dmMessageId: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);

const fileSchema = Type.Object(
  { requests: Type.Array(requestSchema) },
  { additionalProperties: false },
);

/** Security: one owner-only file of pending prompts; it never holds a credential. */
export class FileAuthRequestStore implements AuthRequestStore {
  private readonly store: JsonFileStore<Map<string, AuthRequest>, typeof fileSchema>;

  constructor(filePath: string) {
    this.store = new JsonFileStore<Map<string, AuthRequest>, typeof fileSchema>({
      path: filePath,
      schema: fileSchema,
      label: "Auth requests",
      initial: () => new Map(),
      parse: (value) => {
        const requests = value.requests.flatMap((request) => {
          const accessScope = parseAccessScope(request.accessScope);
          return accessScope ? [{ ...request, accessScope }] : [];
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

  list(): readonly AuthRequest[] {
    return [...this.store.getState().values()];
  }

  async save(request: AuthRequest): Promise<void> {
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
