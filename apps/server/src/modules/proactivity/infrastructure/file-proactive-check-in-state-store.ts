import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { readJsonRecord } from "@shared/record-file";

import {
  EMPTY_PROACTIVE_CHECK_IN_STATE,
  parseProactiveCheckInState,
  type ProactiveCheckInState,
} from "../domain/proactive-check-in-state";
import type { ProactiveCheckInStateStore } from "../ports/proactive-check-in-state-store";

export class FileProactiveCheckInStateStore implements ProactiveCheckInStateStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = resolve(filePath);
  }

  async load(): Promise<ProactiveCheckInState> {
    return (
      (await readJsonRecord(this.filePath, parseProactiveCheckInState)) ??
      EMPTY_PROACTIVE_CHECK_IN_STATE
    );
  }

  async save(state: ProactiveCheckInState): Promise<void> {
    const temporaryPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    await rename(temporaryPath, this.filePath);
  }
}
