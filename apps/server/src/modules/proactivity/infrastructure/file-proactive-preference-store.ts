import { readFile, readdir } from "node:fs/promises";
import { basename, resolve } from "node:path";

import { writeFileAtomic } from "@shared/io/atomic-file";
import { WriteQueue } from "@shared/io/json-file-store";
import { isFileNotFound } from "@shared/kernel/type-guards";

import { renderProactivePreferences } from "../application/proactive-preference-renderer";
import {
  DEFAULT_PROACTIVE_PREFERENCES,
  ProactivePreferenceError,
  type ProactivePreferenceChange,
  type ProactivePreferenceErrorCode,
} from "../domain/proactive-preference";
import type { ProactivePreferences } from "@shared/model/proactivity/proactive-preferences";
import {
  parseProactivePreferences,
  updateProactivePreferences,
} from "./markdown-proactive-preference-format";
import {
  proactivePreferenceKey,
  type ProactivePreferenceTarget,
} from "../domain/proactive-preference-scope";
import type {
  ProactivePreferenceStore,
  StoredProactivePreferences,
} from "../ports/proactive-preference-store";

export class FileProactivePreferenceStore implements ProactivePreferenceStore {
  private readonly directory: string;
  private readonly writeQueue = new WriteQueue();

  constructor(directory: string) {
    this.directory = resolve(directory);
  }

  async read(target: ProactivePreferenceTarget): Promise<ProactivePreferences> {
    const markdown = await this.readMarkdown(this.getFilePath(target));
    return markdown === undefined
      ? DEFAULT_PROACTIVE_PREFERENCES
      : parseProactivePreferences(markdown);
  }

  async list(): Promise<readonly StoredProactivePreferences[]> {
    const files = await this.getFiles();
    return Promise.all(
      files.map(async (path) => {
        const key = basename(path, ".md");
        return {
          key,
          preferences: parseProactivePreferences(await readFile(path, "utf8")),
        };
      }),
    );
  }

  async update(
    target: ProactivePreferenceTarget,
    change: ProactivePreferenceChange,
  ): Promise<ProactivePreferences> {
    try {
      return await this.runWrite(async () => {
        const filePath = this.getFilePath(target);
        const markdown =
          (await this.readMarkdown(filePath)) ??
          renderProactivePreferences(DEFAULT_PROACTIVE_PREFERENCES);
        const updated = updateProactivePreferences(markdown, change);
        await this.write(filePath, updated);
        return parseProactivePreferences(updated);
      });
    } catch (error) {
      if (error instanceof ProactivePreferenceError) {
        throw new TypeError(describeProactivePreferenceError(error.code), { cause: error });
      }
      throw error;
    }
  }

  private async readMarkdown(filePath: string): Promise<string | undefined> {
    try {
      return await readFile(filePath, "utf8");
    } catch (error) {
      if (isFileNotFound(error)) return undefined;
      throw error;
    }
  }

  private async getFiles(): Promise<string[]> {
    let entries;
    try {
      entries = await readdir(this.directory, { withFileTypes: true });
    } catch (error) {
      if (isFileNotFound(error)) return [];
      throw error;
    }

    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => resolve(this.directory, entry.name))
      .toSorted();
  }

  private async write(filePath: string, markdown: string): Promise<void> {
    await writeFileAtomic(filePath, markdown);
  }

  private getFilePath(target: ProactivePreferenceTarget): string {
    return resolve(this.directory, `${proactivePreferenceKey(target)}.md`);
  }

  private runWrite<T>(operation: () => Promise<T>): Promise<T> {
    return this.writeQueue.enqueue(operation);
  }
}

function describeProactivePreferenceError(code: ProactivePreferenceErrorCode): string {
  switch (code) {
    case "topic_required":
      return "Specify a topic.";
    case "note_required":
      return "Specify a note.";
    case "invalid_change_kind":
      return "Invalid preference change kind.";
    case "invalid_delivery_key":
      return "Invalid delivery preference key.";
    case "invalid_delivery_mode":
      return "Specify the delivery mode as one of interrupt, attach, digest, or silent.";
    case "invalid_quiet_hours":
      return "Specify quiet hours as HH:mm-HH:mm.";
    case "invalid_digest_at":
      return "Specify the digest time as HH:mm.";
    case "invalid_max_per_day":
      return "Specify the daily maximum as a non-negative integer.";
    case "invalid_until":
      return "Specify the expiry as YYYY-MM-DD or an ISO date-time.";
    case "invalid_preference_target":
      return "Invalid preference target.";
    default: {
      const exhaustive: never = code;
      throw new Error(`Invalid preference error code: ${String(exhaustive)}`);
    }
  }
}
