import { resolve } from "node:path";

import { parseAccessScope, type AccessScope } from "@shared/kernel/access";
import { writeFileAtomic } from "@shared/io/atomic-file";
import { readJsonRecord } from "@shared/io/record-file";
import { isRecord } from "@shared/kernel/type-guards";

import type { PlannerState, PlannerStateStore } from "../ports/planner-state-store";

export class FilePlannerStateStore implements PlannerStateStore {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = resolve(directory);
  }

  async get(channelId: string, accessScope: AccessScope): Promise<PlannerState | undefined> {
    return readJsonRecord(this.getFilePath(channelId, accessScope), (value) =>
      parsePlannerState(value, channelId, accessScope),
    );
  }

  async save(state: PlannerState): Promise<void> {
    const path = this.getFilePath(state.channelId, state.accessScope);
    await writeFileAtomic(path, `${JSON.stringify(state, null, 2)}\n`);
  }

  private getFilePath(channelId: string, accessScope: AccessScope): string {
    return resolve(this.directory, `${encodeURIComponent(`${channelId}:${accessScope}`)}.json`);
  }
}

function parsePlannerState(
  value: unknown,
  channelId: string,
  accessScope: AccessScope,
): PlannerState {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    value.channelId !== channelId ||
    parseAccessScope(value.accessScope) !== accessScope ||
    typeof value.plansToday !== "number" ||
    !Number.isInteger(value.plansToday) ||
    value.plansToday < 0
  ) {
    throw new Error("Invalid stored planner state.");
  }

  return {
    version: 1,
    channelId,
    accessScope,
    ...optionalText(value, "lastMessageId"),
    ...optionalText(value, "lastSessionKey"),
    ...optionalTimestamp(value, "lastPlannedAt"),
    ...optionalTimestamp(value, "lastAttemptAt"),
    ...optionalText(value, "plansOnDate"),
    plansToday: value.plansToday,
  };
}

function optionalText(value: Record<string, unknown>, key: string): Record<string, string> {
  const entry = value[key];
  if (entry === undefined) return {};
  if (typeof entry !== "string" || entry.length === 0) {
    throw new Error(`Invalid planner ${key}.`);
  }
  return { [key]: entry };
}

function optionalTimestamp(value: Record<string, unknown>, key: string): Record<string, string> {
  const entry = value[key];
  if (entry === undefined) return {};
  if (typeof entry !== "string" || !Number.isFinite(Date.parse(entry))) {
    throw new TypeError(`Invalid planner ${key}.`);
  }
  return { [key]: entry };
}
