import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";
import { isSameDiscordConversationKey, serializeDiscordConversationKey } from "@modules/discord";
import type {
  ConversationInboxStore,
  InboxItem,
  InboxItemOutcome,
  NewInboxItem,
} from "@application/conversation/conversation-inbox";
import { MAX_INBOX_ATTEMPTS } from "@application/conversation/conversation-inbox";

export class MemoryInbox implements ConversationInboxStore {
  private readonly items = new Map<string, InboxItem>();

  async enqueue(item: NewInboxItem): Promise<boolean> {
    const key = itemKey(item.conversationKey, item.id);
    const existing = this.items.get(key);
    let inheritedAttempts = 0;
    if (existing) {
      // Why: A failed or interrupted attempt never completed its turn, so a producer retry may try again while carrying attempts forward.
      if (existing.status !== "failed" && existing.status !== "interrupted") return false;
      if (existing.attempts >= MAX_INBOX_ATTEMPTS) return false;
      inheritedAttempts = existing.attempts;
      this.items.delete(key);
    }
    this.items.set(key, { ...item, status: "pending", attempts: inheritedAttempts });
    return true;
  }

  async claimNext(conversationKey: DiscordConversationKey): Promise<InboxItem | undefined> {
    const next = [...this.items.values()]
      .filter(
        (item) =>
          item.status === "pending" &&
          isSameDiscordConversationKey(item.conversationKey, conversationKey),
      )
      .toSorted(compareItems)[0];
    if (next === undefined) return undefined;

    const claimed: InboxItem = {
      ...next,
      status: "claimed",
      attempts: next.attempts + 1,
      claimedAt: new Date().toISOString(),
    };
    this.items.set(itemKey(claimed.conversationKey, claimed.id), claimed);
    return claimed;
  }

  async finish(item: InboxItem, outcome: InboxItemOutcome, error?: string): Promise<void> {
    this.items.set(itemKey(item.conversationKey, item.id), {
      ...item,
      status: outcome,
      finishedAt: new Date().toISOString(),
      ...(error === undefined ? {} : { error }),
    });
  }

  async getItem(
    conversationKey: DiscordConversationKey,
    id: string,
  ): Promise<InboxItem | undefined> {
    return this.items.get(itemKey(conversationKey, id));
  }

  async recoverClaims(): Promise<number> {
    const claimed = [...this.items.values()].filter((item) => item.status === "claimed");
    for (const item of claimed) {
      this.items.set(itemKey(item.conversationKey, item.id), {
        ...item,
        status: "pending",
        claimedAt: undefined,
      });
    }
    return claimed.length;
  }

  async listPendingConversations(): Promise<readonly DiscordConversationKey[]> {
    const conversations = new Map<string, DiscordConversationKey>();
    for (const item of this.items.values()) {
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

  get(conversationKey: DiscordConversationKey, id: string): InboxItem | undefined {
    return this.items.get(itemKey(conversationKey, id));
  }

  list(): readonly InboxItem[] {
    return [...this.items.values()];
  }
}

function itemKey(conversationKey: DiscordConversationKey, id: string): string {
  return `${serializeDiscordConversationKey(conversationKey)}\u0000${id}`;
}

function compareItems(left: InboxItem, right: InboxItem): number {
  return left.enqueuedAt.localeCompare(right.enqueuedAt) || left.id.localeCompare(right.id);
}
