import { mkdir, readdir, rename } from "node:fs/promises";
import { basename, resolve } from "node:path";

import { readJsonRecord } from "@shared/io/record-file";
import { isFileNotFound } from "@shared/kernel/type-guards";

import { parseSlackDigest } from "../domain/slack-digest";
import type { SlackDigestSpool, SlackDigestSpoolEntry } from "../ports/slack-digest-spool";

export class FileSlackDigestSpool implements SlackDigestSpool {
  private readonly inboxDirectory: string;
  private readonly processedDirectory: string;

  constructor(inboxDirectory: string) {
    this.inboxDirectory = resolve(inboxDirectory);
    this.processedDirectory = resolve(inboxDirectory, "processed");
  }

  async listPending(): Promise<readonly SlackDigestSpoolEntry[]> {
    const entries = await this.listJsonFiles();
    const pending = await Promise.all(
      entries.map(async (path): Promise<SlackDigestSpoolEntry | undefined> => {
        const digest = await readJsonRecord(path, parseSlackDigest);
        return digest === undefined ? undefined : { path, digest };
      }),
    );
    return pending.filter((entry): entry is SlackDigestSpoolEntry => entry !== undefined);
  }

  async markProcessed(entry: SlackDigestSpoolEntry): Promise<void> {
    await mkdir(this.processedDirectory, { recursive: true });
    await rename(entry.path, resolve(this.processedDirectory, basename(entry.path)));
  }

  private async listJsonFiles(): Promise<readonly string[]> {
    let entries;
    try {
      entries = await readdir(this.inboxDirectory, { withFileTypes: true });
    } catch (error) {
      if (isFileNotFound(error)) return [];
      throw error;
    }

    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name)
      .toSorted((left, right) => left.localeCompare(right))
      .map((name) => resolve(this.inboxDirectory, name));
  }
}
