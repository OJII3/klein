import { randomUUID } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Type } from "typebox";
import { Check, Errors } from "typebox/value";

import { readJsonRecord } from "@shared/record-file";

import type { DiscordDmAccessDecision } from "../domain/discord-access-policy";
import type { DiscordDmAccessStore } from "../ports/discord-dm-access-store";

const DiscordIdSchema = Type.String({ minLength: 1 });
const DiscordDmAccessDecisionSchema = Type.Union([Type.Literal("allow"), Type.Literal("deny")]);
const DiscordDmAccessRecordSchema = Type.Object(
  {
    decision: DiscordDmAccessDecisionSchema,
    decidedAt: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
const DiscordDmAccessFileSchema = Type.Object(
  {
    users: Type.Optional(
      Type.Record(DiscordIdSchema, DiscordDmAccessRecordSchema, {
        additionalProperties: false,
      }),
    ),
  },
  { additionalProperties: false },
);

interface DiscordDmAccessRecord {
  readonly decision: DiscordDmAccessDecision;
  readonly decidedAt: string;
}

export class FileDiscordDmAccessStore implements DiscordDmAccessStore {
  private users = new Map<string, DiscordDmAccessRecord>();
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    const users = await readJsonRecord(this.filePath, (value) => this.parseFile(value));
    this.users = new Map(Object.entries(users ?? {}));
  }

  get(userId: string): DiscordDmAccessDecision | undefined {
    return this.users.get(userId)?.decision;
  }

  async set(
    userId: string,
    decision: DiscordDmAccessDecision,
    at: string | number | Date,
  ): Promise<void> {
    this.users.set(userId, { decision, decidedAt: toIsoTimestamp(at) });
    this.writeQueue = this.writeQueue.catch(() => undefined).then(() => this.persist());
    await this.writeQueue;
  }

  private parseFile(value: unknown): Readonly<Record<string, DiscordDmAccessRecord>> {
    if (!Check(DiscordDmAccessFileSchema, value)) {
      const errors = Errors(DiscordDmAccessFileSchema, value)
        .slice(0, 5)
        .map((error) => `${error.instancePath || "$"}: ${error.message}`)
        .join("; ");
      throw new Error(`Discord DM access decisions are invalid: ${this.filePath}. ${errors}`);
    }
    return value.users ?? {};
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(
        temporaryPath,
        `${JSON.stringify({ users: Object.fromEntries(this.users) }, undefined, 2)}\n`,
        "utf8",
      );
      await rename(temporaryPath, this.filePath);
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }
}

function toIsoTimestamp(at: string | number | Date): string {
  return at instanceof Date ? at.toISOString() : new Date(at).toISOString();
}
