import { randomUUID } from "node:crypto";
import { link, mkdir, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { AgentEvent, AgentEventContent } from "@shared/model/agent/agent-event";
import type { ProactiveSignal } from "@shared/model/proactivity/proactive-signal";
import type {
  DiscordImageAttachment,
  DiscordMessage,
  DiscordReplyReference,
  DiscordUser,
} from "@shared/model/discord/message";
import { parseAccessScope, type AccessScope } from "@shared/model/access";
import { writeFileAtomic } from "@shared/io/atomic-file";
import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";
import {
  isDiscordConversationKey,
  isSameDiscordConversationKey,
  serializeDiscordConversationKey,
} from "@modules/discord";
import { readJsonRecord } from "@shared/io/record-file";
import { getErrorCode, isFileNotFound, isRecord } from "@shared/kernel/type-guards";

export type InboxItemStatus = "pending" | "claimed" | "done" | "interrupted" | "failed";

export type InboxItemOutcome = "done" | "interrupted" | "failed";

export const MAX_INBOX_ATTEMPTS = 3;

/**
 * Why: a failed or interrupted inbox item at the attempt limit can never be retried,
 * so producers must stop advancing their own state instead of treating it as delivered.
 */
export class TerminalInboxEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerminalInboxEventError";
  }
}

export function isTerminalInboxEventError(error: unknown): error is TerminalInboxEventError {
  return error instanceof TerminalInboxEventError;
}

export type InboxEventCompletion =
  | { readonly kind: "worker-result"; readonly workerId: string }
  | {
      readonly kind: "initiative-result";
      readonly goalId: string;
      readonly signal: ProactiveSignal;
    };

interface InboxItemBase {
  readonly id: string;
  readonly conversationKey: DiscordConversationKey;
  readonly accessScope?: AccessScope;
  readonly ownerFeaturesAllowed?: boolean;
  readonly enqueuedAt: string;
  readonly status: InboxItemStatus;
  readonly attempts: number;
  readonly claimedAt?: string;
  readonly finishedAt?: string;
  readonly error?: string;
}

interface NewInboxItemBase {
  readonly id: string;
  readonly conversationKey: DiscordConversationKey;
  readonly accessScope?: AccessScope;
  readonly ownerFeaturesAllowed?: boolean;
  readonly enqueuedAt: string;
}

export type InboxItem =
  | (InboxItemBase & { readonly kind: "discord.message"; readonly message: DiscordMessage })
  | (InboxItemBase & {
      readonly kind: "agent.event";
      readonly event: AgentEvent;
      readonly completion?: InboxEventCompletion;
    });

export type NewInboxItem =
  | (NewInboxItemBase & { readonly kind: "discord.message"; readonly message: DiscordMessage })
  | (NewInboxItemBase & {
      readonly kind: "agent.event";
      readonly event: AgentEvent;
      readonly completion?: InboxEventCompletion;
    });

export interface ConversationInboxStore {
  enqueue(item: NewInboxItem): Promise<boolean>;
  claimNext(conversationKey: DiscordConversationKey): Promise<InboxItem | undefined>;
  getItem(conversationKey: DiscordConversationKey, id: string): Promise<InboxItem | undefined>;
  finish(item: InboxItem, outcome: InboxItemOutcome, error?: string): Promise<void>;
  recoverClaims(): Promise<number>;
  listPendingConversations(): Promise<readonly DiscordConversationKey[]>;
}

export interface ConversationInboxOptions {
  readonly maxCompletedItemsPerConversation?: number;
}

export const DEFAULT_MAX_COMPLETED_ITEMS_PER_CONVERSATION = 100;

type InboxItemDirectory = "pending" | "claimed" | "completed";

interface DirectoryItem {
  readonly item: InboxItem;
  readonly path: string;
}

export class ConversationInbox implements ConversationInboxStore {
  private readonly inboxDirectory: string;
  private readonly maxCompletedItemsPerConversation: number;
  private readonly legacyMigrations = new Map<string, Promise<void>>();

  constructor(stateDir: string, options: ConversationInboxOptions = {}) {
    this.inboxDirectory = resolve(stateDir, "inbox");
    this.maxCompletedItemsPerConversation = resolveMaxCompletedItems(
      options.maxCompletedItemsPerConversation,
    );
  }

  async enqueue(item: NewInboxItem): Promise<boolean> {
    const conversationDirectory = this.getConversationDirectory(item.conversationKey);
    await mkdir(conversationDirectory, { recursive: true });
    await this.migrateLegacyConversation(item.conversationKey);

    const pendingPath = this.getStatusItemPath(item.conversationKey, item.id, "pending");
    if (
      (await pathExists(pendingPath)) ||
      (await pathExists(this.getStatusItemPath(item.conversationKey, item.id, "claimed")))
    ) {
      return false;
    }
    const completedPath = this.getStatusItemPath(item.conversationKey, item.id, "completed");
    let inheritedAttempts = 0;
    if (await pathExists(completedPath)) {
      const existing = await this.readItem(completedPath);
      // Why: A failed or interrupted attempt never completed its turn, so a producer retry may try again while carrying attempts forward.
      if (existing?.status !== "failed" && existing?.status !== "interrupted") return false;
      if (existing.attempts >= MAX_INBOX_ATTEMPTS) return false;
      inheritedAttempts = existing.attempts;
      await unlink(completedPath).catch((error: unknown) => {
        if (!isFileNotFound(error)) throw error;
      });
    }

    const pending: InboxItem = { ...item, status: "pending", attempts: inheritedAttempts };
    const temporaryPath = this.getTemporaryPath(pendingPath);
    await mkdir(dirname(pendingPath), { recursive: true });
    await writeFile(temporaryPath, serializeItem(pending), "utf8");
    try {
      await link(temporaryPath, pendingPath);
      return true;
    } catch (error) {
      if (getErrorCode(error) === "EEXIST") return false;
      throw error;
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }

  async claimNext(conversationKey: DiscordConversationKey): Promise<InboxItem | undefined> {
    await this.migrateLegacyConversation(conversationKey);
    const pending = (
      await this.readDirectoryItems(this.getStatusDirectory(conversationKey, "pending"))
    )
      .filter(
        ({ item }) =>
          item.status === "pending" &&
          isSameDiscordConversationKey(item.conversationKey, conversationKey),
      )
      .toSorted((left, right) => compareItems(left.item, right.item));
    for (const { item, path } of pending) {
      const claimedPath = this.getStatusItemPath(conversationKey, item.id, "claimed");
      await mkdir(dirname(claimedPath), { recursive: true });
      try {
        await rename(path, claimedPath);
      } catch (error) {
        if (isFileNotFound(error)) continue;
        throw error;
      }

      const claimed: InboxItem = {
        ...item,
        status: "claimed",
        attempts: item.attempts + 1,
        claimedAt: new Date().toISOString(),
      };
      try {
        await writeFileAtomic(claimedPath, serializeItem(claimed));
      } catch (error) {
        await rename(claimedPath, path).catch(() => undefined);
        throw error;
      }
      return claimed;
    }
    return undefined;
  }

  async getItem(
    conversationKey: DiscordConversationKey,
    id: string,
  ): Promise<InboxItem | undefined> {
    await this.migrateLegacyConversation(conversationKey);
    for (const directory of ["pending", "claimed", "completed"] as const) {
      const path = this.getStatusItemPath(conversationKey, id, directory);
      if (await pathExists(path)) return this.readItem(path);
    }
    return undefined;
  }

  async finish(item: InboxItem, outcome: InboxItemOutcome, error?: string): Promise<void> {
    const finished: InboxItem = {
      ...item,
      status: outcome,
      finishedAt: new Date().toISOString(),
      ...(error === undefined ? {} : { error }),
    };
    const completedPath = this.getStatusItemPath(item.conversationKey, item.id, "completed");
    const sourcePath = await this.findItemPath(item);
    if (sourcePath !== undefined && sourcePath !== completedPath) {
      await mkdir(dirname(completedPath), { recursive: true });
      await writeFileAtomic(sourcePath, serializeItem(finished));
      try {
        await rename(sourcePath, completedPath);
      } catch (renameError) {
        if (!isFileNotFound(renameError)) throw renameError;
        await writeFileAtomic(completedPath, serializeItem(finished));
      }
    } else {
      await writeFileAtomic(completedPath, serializeItem(finished));
    }
    await this.pruneCompleted(item.conversationKey);
  }

  async recoverClaims(): Promise<number> {
    const directories = await this.listConversationDirectories();
    let recovered = 0;
    for (const directory of directories) {
      await this.migrateLegacyDirectory(directory);
      const claimed = await this.readDirectoryItems(resolve(directory, "claimed"));
      for (const { item, path } of claimed) {
        if (isTerminalStatus(item.status)) {
          const completedPath = resolve(
            directory,
            "completed",
            `${encodeURIComponent(item.id)}.json`,
          );
          await mkdir(dirname(completedPath), { recursive: true });
          await rename(path, completedPath).catch((error: unknown) => {
            if (!isFileNotFound(error)) throw error;
          });
          await this.pruneCompleted(item.conversationKey);
          continue;
        }
        const pending: InboxItem = {
          ...item,
          status: "pending",
          claimedAt: undefined,
        };
        await writeFileAtomic(path, serializeItem(pending));
        const pendingPath = resolve(directory, "pending", `${encodeURIComponent(item.id)}.json`);
        await mkdir(dirname(pendingPath), { recursive: true });
        await rename(path, pendingPath).catch((error: unknown) => {
          if (!isFileNotFound(error)) throw error;
        });
        recovered += 1;
      }
    }
    return recovered;
  }

  async listPendingConversations(): Promise<readonly DiscordConversationKey[]> {
    const conversations = new Map<string, DiscordConversationKey>();
    const directories = await this.listConversationDirectories();
    const items = (
      await Promise.all(
        directories.map(async (directory) => {
          await this.migrateLegacyDirectory(directory);
          return this.readDirectoryItems(resolve(directory, "pending"));
        }),
      )
    ).flat();
    for (const { item } of items) {
      if (item.status !== "pending") continue;
      conversations.set(
        serializeDiscordConversationKey(item.conversationKey),
        item.conversationKey,
      );
    }
    return [...conversations]
      .toSorted(([left], [right]) => left.localeCompare(right))
      .map(([, conversationKey]) => conversationKey);
  }

  private async listConversationDirectories(): Promise<readonly string[]> {
    let entries;
    try {
      entries = await readdir(this.inboxDirectory, { withFileTypes: true });
    } catch (error) {
      if (isFileNotFound(error)) return [];
      throw error;
    }
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => resolve(this.inboxDirectory, entry.name));
  }

  private async readDirectoryItems(directory: string): Promise<readonly DirectoryItem[]> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isFileNotFound(error)) return [];
      throw error;
    }
    const items = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map(async (entry) => {
          const path = resolve(directory, entry.name);
          const item = await this.readItem(path);
          return item === undefined ? undefined : { item, path };
        }),
    );
    return items.filter((item): item is DirectoryItem => item !== undefined);
  }

  private async migrateLegacyConversation(conversationKey: DiscordConversationKey): Promise<void> {
    await this.migrateLegacyDirectory(this.getConversationDirectory(conversationKey));
  }

  private async migrateLegacyDirectory(directory: string): Promise<void> {
    const resolvedDirectory = resolve(directory);
    const existing = this.legacyMigrations.get(resolvedDirectory);
    if (existing) {
      await existing;
      return;
    }
    const migration = this.performLegacyMigration(resolvedDirectory);
    this.legacyMigrations.set(resolvedDirectory, migration);
    try {
      await migration;
    } finally {
      if (this.legacyMigrations.get(resolvedDirectory) === migration) {
        this.legacyMigrations.delete(resolvedDirectory);
      }
    }
  }

  private async performLegacyMigration(directory: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isFileNotFound(error)) return;
      throw error;
    }
    const completedConversations = new Map<string, DiscordConversationKey>();
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const sourcePath = resolve(directory, entry.name);
      const item = await this.readItem(sourcePath);
      if (!item) continue;
      const itemDirectoryName = encodeURIComponent(
        serializeDiscordConversationKey(item.conversationKey),
      );
      if (resolve(this.inboxDirectory, itemDirectoryName) !== directory) continue;
      const targetDirectory = statusDirectoryFor(item.status);
      if (targetDirectory === "completed") {
        completedConversations.set(
          serializeDiscordConversationKey(item.conversationKey),
          item.conversationKey,
        );
      }
      const targetPath = resolve(directory, targetDirectory, `${encodeURIComponent(item.id)}.json`);
      await mkdir(dirname(targetPath), { recursive: true });
      if (await pathExists(targetPath)) {
        await unlink(sourcePath).catch((error: unknown) => {
          if (!isFileNotFound(error)) throw error;
        });
        continue;
      }
      try {
        await rename(sourcePath, targetPath);
      } catch (error) {
        // Why: Another caller may have migrated the same legacy file concurrently; the target now holds it.
        if (!isFileNotFound(error)) throw error;
      }
    }
    for (const conversationKey of completedConversations.values()) {
      await this.pruneCompleted(conversationKey);
    }
  }

  private async findItemPath(item: InboxItem): Promise<string | undefined> {
    for (const directory of ["claimed", "pending", "completed"] as const) {
      const path = this.getStatusItemPath(item.conversationKey, item.id, directory);
      if (await pathExists(path)) return path;
    }
    return undefined;
  }

  private async readItem(path: string): Promise<InboxItem | undefined> {
    return readJsonRecord(path, parseInboxItem);
  }

  private async pruneCompleted(conversationKey: DiscordConversationKey): Promise<void> {
    const directory = this.getStatusDirectory(conversationKey, "completed");
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isFileNotFound(error)) return;
      throw error;
    }
    const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".json"));
    const excess = files.length - this.maxCompletedItemsPerConversation;
    if (excess <= 0) return;

    const withStats = await Promise.all(
      files.map(async (entry) => {
        const path = resolve(directory, entry.name);
        try {
          const stats = await stat(path, { bigint: true });
          return { path, name: entry.name, mtimeNs: stats.mtimeNs };
        } catch (error) {
          if (isFileNotFound(error)) return undefined;
          throw error;
        }
      }),
    );
    const ordered = withStats
      .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
      .toSorted((left, right) => {
        if (left.mtimeNs !== right.mtimeNs) return left.mtimeNs < right.mtimeNs ? -1 : 1;
        return left.name.localeCompare(right.name);
      });
    const removeCount = Math.min(excess, ordered.length);
    await Promise.all(
      ordered.slice(0, removeCount).map((entry) =>
        unlink(entry.path).catch((error: unknown) => {
          if (!isFileNotFound(error)) throw error;
        }),
      ),
    );
  }

  private getConversationDirectory(conversationKey: DiscordConversationKey): string {
    return resolve(
      this.inboxDirectory,
      encodeURIComponent(serializeDiscordConversationKey(conversationKey)),
    );
  }

  private getStatusDirectory(
    conversationKey: DiscordConversationKey,
    directory: InboxItemDirectory,
  ): string {
    return resolve(this.getConversationDirectory(conversationKey), directory);
  }

  private getStatusItemPath(
    conversationKey: DiscordConversationKey,
    id: string,
    directory: InboxItemDirectory,
  ): string {
    return resolve(
      this.getStatusDirectory(conversationKey, directory),
      `${encodeURIComponent(id)}.json`,
    );
  }

  private getTemporaryPath(targetPath: string): string {
    return `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  }
}

function statusDirectoryFor(status: InboxItemStatus): InboxItemDirectory {
  if (status === "pending") return "pending";
  if (status === "claimed") return "claimed";
  return "completed";
}

function isTerminalStatus(status: InboxItemStatus): boolean {
  return status === "done" || status === "interrupted" || status === "failed";
}

function resolveMaxCompletedItems(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_COMPLETED_ITEMS_PER_CONVERSATION;
  if (!Number.isInteger(value) || value < 0) {
    throw new Error("maxCompletedItemsPerConversation must be a non-negative integer");
  }
  return value;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isFileNotFound(error)) return false;
    throw error;
  }
}

function serializeItem(item: InboxItem): string {
  return `${JSON.stringify(item, null, 2)}\n`;
}

function compareItems(left: InboxItem, right: InboxItem): number {
  return left.enqueuedAt.localeCompare(right.enqueuedAt) || left.id.localeCompare(right.id);
}

function parseInboxItem(value: unknown): InboxItem {
  if (!isInboxItem(value)) throw new Error("Invalid inbox item");
  return value;
}

function isInboxItem(value: unknown): value is InboxItem {
  if (!isRecord(value)) return false;
  if (!hasInboxItemFields(value)) return false;
  if (value.kind === "discord.message") return isDiscordMessage(value.message);
  if (value.kind === "agent.event") {
    return (
      isAgentEvent(value.event) &&
      (value.completion === undefined || isInboxEventCompletion(value.completion))
    );
  }
  return false;
}

function isInboxEventCompletion(value: unknown): value is InboxEventCompletion {
  if (!isRecord(value)) return false;
  if (value.kind === "worker-result") {
    return typeof value.workerId === "string" && value.workerId.length > 0;
  }
  if (value.kind === "initiative-result") {
    if (typeof value.goalId !== "string" || value.goalId.length === 0) return false;
    return isInboxInitiativeSignal(value.signal);
  }
  return false;
}

function isInboxInitiativeSignal(value: unknown): value is ProactiveSignal {
  return (
    isRecord(value) &&
    value.version === 1 &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.channelId === "string" &&
    value.channelId.length > 0 &&
    parseAccessScope(value.accessScope) !== undefined &&
    (value.audience === "owner" || value.audience === "public") &&
    isRecord(value.source) &&
    typeof value.source.kind === "string" &&
    typeof value.topic === "string" &&
    typeof value.title === "string" &&
    typeof value.summary === "string" &&
    typeof value.urgency === "string" &&
    typeof value.dedupeKey === "string" &&
    typeof value.observedAt === "string" &&
    typeof value.status === "string"
  );
}

function hasInboxItemFields(value: Record<string, unknown>): boolean {
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    isDiscordConversationKey(value.conversationKey) &&
    (value.accessScope === undefined || parseAccessScope(value.accessScope) !== undefined) &&
    (value.ownerFeaturesAllowed === undefined || typeof value.ownerFeaturesAllowed === "boolean") &&
    typeof value.enqueuedAt === "string" &&
    value.enqueuedAt.length > 0 &&
    isInboxItemStatus(value.status) &&
    typeof value.attempts === "number" &&
    Number.isInteger(value.attempts) &&
    value.attempts >= 0 &&
    (value.claimedAt === undefined || typeof value.claimedAt === "string") &&
    (value.finishedAt === undefined || typeof value.finishedAt === "string") &&
    (value.error === undefined || typeof value.error === "string")
  );
}

function isInboxItemStatus(value: unknown): value is InboxItemStatus {
  return (
    value === "pending" ||
    value === "claimed" ||
    value === "done" ||
    value === "interrupted" ||
    value === "failed"
  );
}

function isDiscordMessage(value: unknown): value is DiscordMessage {
  return (
    isRecord(value) &&
    typeof value.occurredAt === "string" &&
    typeof value.channelId === "string" &&
    (value.channelName === undefined || typeof value.channelName === "string") &&
    (value.guildId === undefined || typeof value.guildId === "string") &&
    (value.guildName === undefined || typeof value.guildName === "string") &&
    (value.parentChannelId === undefined || typeof value.parentChannelId === "string") &&
    (value.parentChannelName === undefined || typeof value.parentChannelName === "string") &&
    (value.threadId === undefined || typeof value.threadId === "string") &&
    isDiscordUser(value.author) &&
    typeof value.content === "string" &&
    typeof value.id === "string" &&
    Array.isArray(value.images) &&
    value.images.every((image) => isDiscordImageAttachment(image)) &&
    (value.replyTo === undefined || isDiscordReplyReference(value.replyTo)) &&
    (value.mentionsSelf === undefined || typeof value.mentionsSelf === "boolean")
  );
}

function isDiscordUser(value: unknown): value is DiscordUser {
  return (
    isRecord(value) &&
    typeof value.bot === "boolean" &&
    typeof value.id === "string" &&
    typeof value.username === "string" &&
    typeof value.displayName === "string"
  );
}

function isDiscordImageAttachment(value: unknown): value is DiscordImageAttachment {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.filename === "string" &&
    typeof value.mimeType === "string" &&
    typeof value.data === "string"
  );
}

function isDiscordReplyReference(value: unknown): value is DiscordReplyReference {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    (value.author === undefined || isDiscordUser(value.author)) &&
    (value.content === undefined || typeof value.content === "string")
  );
}

function isAgentEvent(value: unknown): value is AgentEvent {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.occurredAt === "string" &&
    typeof value.type === "string" &&
    typeof value.source === "string" &&
    Array.isArray(value.content) &&
    value.content.every((content) => isAgentEventContent(content))
  );
}

function isAgentEventContent(value: unknown): value is AgentEventContent {
  if (!isRecord(value)) return false;
  if (value.type === "text") return typeof value.text === "string";
  if (value.type === "image") {
    return typeof value.data === "string" && typeof value.mimeType === "string";
  }
  return false;
}
