import { randomUUID } from "node:crypto";
import { chmod, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Type } from "typebox";
import { Check, Errors } from "typebox/value";

import { parseAccessScope } from "@shared/access";
import { readJsonRecord } from "@shared/record-file";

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
  private requests = new Map<string, AuthRequest>();
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    const requests = await readJsonRecord(this.filePath, (value) => {
      if (!Check(fileSchema, value)) {
        const errors = Errors(fileSchema, value)
          .slice(0, 5)
          .map((error) => `${error.instancePath || "$"}: ${error.message}`)
          .join("; ");
        throw new Error(`Auth requests are invalid: ${this.filePath}. ${errors}`);
      }
      return value.requests.flatMap((request) => {
        const accessScope = parseAccessScope(request.accessScope);
        return accessScope ? [{ ...request, accessScope }] : [];
      });
    });
    this.requests = new Map((requests ?? []).map((request) => [request.requestId, request]));
  }

  list(): readonly AuthRequest[] {
    return [...this.requests.values()];
  }

  async save(request: AuthRequest): Promise<void> {
    this.requests.set(request.requestId, request);
    await this.persistQueued();
  }

  async remove(requestId: string): Promise<void> {
    if (!this.requests.delete(requestId)) return;
    await this.persistQueued();
  }

  private persistQueued(): Promise<void> {
    this.writeQueue = this.writeQueue.catch(() => undefined).then(() => this.persist());
    return this.writeQueue;
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(
        temporaryPath,
        `${JSON.stringify({ requests: this.list() }, undefined, 2)}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
      await rename(temporaryPath, this.filePath);
      if (process.platform !== "win32") await chmod(this.filePath, 0o600);
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }
}
