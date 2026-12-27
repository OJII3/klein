import assert from "node:assert/strict";
import test from "node:test";

import { isRecord } from "@shared/kernel/type-guards";

import type { DiscordDmAccessDecision } from "@modules/channel-access/domain/discord-access-policy";
import type { PendingDiscordDmAccessRequest } from "@modules/channel-access/domain/discord-dm-access-request";
import {
  DiscordDmAccessRequester,
  type DiscordDmAccessButtonInteraction,
  type DiscordDmAccessClient,
} from "./discord-dm-access-requester";

interface ContainerJson {
  readonly components: ReadonlyArray<{
    readonly content?: string;
    readonly components?: ReadonlyArray<{ readonly custom_id?: string; readonly label?: string }>;
  }>;
}

function parseContainerJson(value: unknown): ContainerJson {
  assert.ok(isRecord(value));
  assert.ok(Array.isArray(value.components));
  return {
    components: value.components.map((entry: unknown) => {
      assert.ok(isRecord(entry));
      const nested = Array.isArray(entry.components)
        ? entry.components.map((button: unknown) => {
            assert.ok(isRecord(button));
            return {
              ...(typeof button.custom_id === "string" ? { custom_id: button.custom_id } : {}),
              ...(typeof button.label === "string" ? { label: button.label } : {}),
            };
          })
        : undefined;
      return {
        ...(typeof entry.content === "string" ? { content: entry.content } : {}),
        ...(nested ? { components: nested } : {}),
      };
    }),
  };
}

function toJson(payload: {
  components: ReadonlyArray<{ toJSON: () => unknown }>;
}): ContainerJson[] {
  return payload.components.map((component) => parseContainerJson(component.toJSON()));
}

function createHarness() {
  const sent: Array<{ components: ReadonlyArray<{ toJSON: () => unknown }> }> = [];
  const edits: Array<{ components: ReadonlyArray<{ toJSON: () => unknown }> }> = [];
  const channel = {
    send: async (payload: { components: ReadonlyArray<{ toJSON: () => unknown }> }) => {
      sent.push(payload);
      return { id: `pending-message-${sent.length}` };
    },
    messages: {
      fetch: async (messageId: string) => ({
        id: messageId,
        edit: async (payload: { components: ReadonlyArray<{ toJSON: () => unknown }> }) => {
          edits.push(payload);
        },
      }),
    },
  };
  const ownerMessages: Array<{ components: ReadonlyArray<{ toJSON: () => unknown }> }> = [];
  const owner = {
    send: async (payload: { components: ReadonlyArray<{ toJSON: () => unknown }> }) => {
      ownerMessages.push(payload);
      return { id: "owner-message" };
    },
  };
  const client: DiscordDmAccessClient = {
    channels: { fetch: async () => channel },
    users: { fetch: async () => owner },
    guilds: { cache: new Map() },
  };
  const decisions = new Map<string, DiscordDmAccessDecision>();
  const accessStore = {
    get: (userId: string) => decisions.get(userId),
    set: async (userId: string, decision: DiscordDmAccessDecision) => {
      decisions.set(userId, decision);
    },
  };
  const persisted = new Map<string, PendingDiscordDmAccessRequest>();
  const requestStore = {
    list: () => [...persisted.values()],
    save: async (request: PendingDiscordDmAccessRequest) => {
      persisted.set(request.requestId, request);
    },
    remove: async (requestId: string) => {
      persisted.delete(requestId);
    },
  };
  const requester = new DiscordDmAccessRequester(client, accessStore, requestStore, "owner-123");

  return {
    accessStore,
    client,
    decisions,
    edits,
    ownerMessages,
    persisted,
    requester,
    requestStore,
    sent,
  };
}

const request = {
  channelId: "dm-channel",
  pendingChannelId: "dm-channel",
  requesterUserId: "user-123",
  displayName: "ゲスト",
} as const;

test("asks the owner in a DM and posts the pending notice to the requester", async () => {
  const harness = createHarness();

  await harness.requester.request(request);

  const [pending] = harness.sent;
  assert.ok(pending);
  assert.match(toJson(pending)[0]?.components[0]?.content ?? "", /オーナーに確認中/u);

  const [ownerMessage] = harness.ownerMessages;
  assert.ok(ownerMessage);
  const [container] = toJson(ownerMessage);
  assert.match(container?.components[0]?.content ?? "", /DM の許可リクエスト/u);
  assert.match(container?.components[0]?.content ?? "", /ダイレクトメッセージ/u);
  assert.match(container?.components[0]?.content ?? "", /ゲスト/u);
  assert.doesNotMatch(container?.components[0]?.content ?? "", /サーバー:/u);
  assert.deepEqual(
    container?.components[1]?.components?.map((button) => button.label),
    ["許可", "拒否"],
  );
  assert.ok(container?.components[1]?.components?.[0]?.custom_id?.startsWith("dm-access:allow:"));
});

test("allows the user and notifies the requester when the owner accepts", async () => {
  const harness = createHarness();
  await harness.requester.request(request);

  const [ownerMessage] = harness.ownerMessages;
  assert.ok(ownerMessage);
  const customId = toJson(ownerMessage)[0]?.components[1]?.components?.[0]?.custom_id;
  assert.ok(customId);

  const updated: Array<{ components: ReadonlyArray<{ toJSON: () => unknown }> }> = [];
  const interaction: DiscordDmAccessButtonInteraction = {
    customId,
    user: { id: "owner-123" },
    reply: async () => undefined,
    update: async (payload) => {
      updated.push(payload);
    },
  };

  assert.equal(await harness.requester.handleButton(interaction), true);
  assert.equal(harness.decisions.get("user-123"), "allow");
  assert.match(toJson(updated[0])[0]?.components[0]?.content ?? "", /許可しました/u);
  assert.match(toJson(harness.edits[0])[0]?.components[0]?.content ?? "", /許可されました/u);
  assert.equal(harness.persisted.size, 0);
});

test("denies the user and does not create a second request", async () => {
  const harness = createHarness();
  await harness.requester.request(request);

  const [ownerMessage] = harness.ownerMessages;
  assert.ok(ownerMessage);
  const customId = toJson(ownerMessage)[0]?.components[1]?.components?.[1]?.custom_id;
  assert.ok(customId);

  const interaction: DiscordDmAccessButtonInteraction = {
    customId,
    user: { id: "owner-123" },
    reply: async () => undefined,
    update: async () => undefined,
  };

  assert.equal(await harness.requester.handleButton(interaction), true);
  assert.equal(harness.decisions.get("user-123"), "deny");
  assert.match(toJson(harness.edits[0])[0]?.components[0]?.content ?? "", /拒否されました/u);

  await harness.requester.request(request);

  assert.equal(harness.sent.length, 1);
  assert.equal(harness.ownerMessages.length, 1);
  assert.equal(harness.persisted.size, 0);
});
