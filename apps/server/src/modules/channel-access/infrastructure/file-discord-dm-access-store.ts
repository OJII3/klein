import { Type } from "typebox";

import { JsonFileStore } from "@shared/io/json-file-store";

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

type DiscordDmAccessState = Readonly<Record<string, DiscordDmAccessRecord>>;

export class FileDiscordDmAccessStore implements DiscordDmAccessStore {
  private readonly store: JsonFileStore<DiscordDmAccessState, typeof DiscordDmAccessFileSchema>;

  constructor(filePath: string) {
    this.store = new JsonFileStore<DiscordDmAccessState, typeof DiscordDmAccessFileSchema>({
      path: filePath,
      schema: DiscordDmAccessFileSchema,
      label: "Discord DM access decisions",
      initial: () => ({}),
      parse: (value) => value.users ?? {},
      serialize: (users) => ({ users }),
    });
  }

  async load(): Promise<void> {
    await this.store.load();
  }

  get(userId: string): DiscordDmAccessDecision | undefined {
    return this.store.getState()[userId]?.decision;
  }

  async set(
    userId: string,
    decision: DiscordDmAccessDecision,
    at: string | number | Date,
  ): Promise<void> {
    const record = { decision, decidedAt: toIsoTimestamp(at) };
    await this.store.update((users) => ({ ...users, [userId]: record }));
  }
}

function toIsoTimestamp(at: string | number | Date): string {
  return at instanceof Date ? at.toISOString() : new Date(at).toISOString();
}
