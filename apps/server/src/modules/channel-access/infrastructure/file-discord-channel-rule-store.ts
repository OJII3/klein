import { readFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";

import { writeFileAtomic } from "@shared/io/atomic-file";
import { isFileNotFound } from "@shared/kernel/type-guards";

import type { DiscordChannelRuleStore } from "../ports/discord-channel-rule-store";

export class FileDiscordChannelRuleStore implements DiscordChannelRuleStore {
  constructor(private readonly directory: string) {}

  async get(guildId: string, channelId: string): Promise<string | undefined> {
    try {
      const rule = await readFile(this.getFilePath(guildId, channelId), "utf8");
      return rule.trim() || undefined;
    } catch (error) {
      if (isFileNotFound(error)) return undefined;
      throw error;
    }
  }

  async set(guildId: string, channelId: string, rule: string): Promise<void> {
    const filePath = this.getFilePath(guildId, channelId);
    const normalizedRule = rule.trim();
    if (!normalizedRule) {
      await unlink(filePath).catch((error: unknown) => {
        if (!isFileNotFound(error)) throw error;
      });
      return;
    }

    await writeFileAtomic(filePath, normalizedRule);
  }

  private getFilePath(guildId: string, channelId: string): string {
    return resolve(
      this.directory,
      encodeURIComponent(guildId),
      `${encodeURIComponent(channelId)}.txt`,
    );
  }
}
