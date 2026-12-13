import { resolve } from "node:path";

import { writeFileAtomic } from "@shared/io/atomic-file";
import { readJsonRecord } from "@shared/io/record-file";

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
    await writeFileAtomic(this.filePath, `${JSON.stringify(state, null, 2)}\n`);
  }
}
