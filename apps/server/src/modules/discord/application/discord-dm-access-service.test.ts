import assert from "node:assert/strict";
import test from "node:test";

import { createDiscordDmAccessButtonId } from "../domain/discord-dm-access-request";
import type { PendingDiscordDmAccessRequest } from "../domain/discord-dm-access-request";
import type { DiscordDmAccessDecision } from "../domain/discord-access-policy";
import { DiscordDmAccessService } from "./discord-dm-access-service";
import type { DiscordApprovalPresentation } from "./discord-approval-service";

const NOW = Date.parse("2026-12-03T12:00:00.000Z");

function createHarness(
  options: {
    readonly decisions?: Readonly<Record<string, DiscordDmAccessDecision>>;
    readonly seedRequests?: readonly PendingDiscordDmAccessRequest[];
  } = {},
) {
  const decisions = new Map(Object.entries(options.decisions ?? {}));
  const decisionWrites: Array<{
    userId: string;
    decision: DiscordDmAccessDecision;
    at: string | number | Date;
  }> = [];
  const persisted = new Map(
    (options.seedRequests ?? []).map((request) => [request.requestId, request]),
  );
  const posted: PendingDiscordDmAccessRequest[] = [];
  const ownerRequests: PendingDiscordDmAccessRequest[] = [];

  const presentation: DiscordApprovalPresentation<PendingDiscordDmAccessRequest> = {
    postPendingNotice: async (request) => {
      posted.push(request);
      return { messageId: "pending-message-1" };
    },
    sendOwnerRequest: async (request) => {
      ownerRequests.push(request);
      return { messageId: "owner-message-1" };
    },
    updatePendingNotice: async () => undefined,
  };

  const service = new DiscordDmAccessService({
    accessStore: {
      get: (userId) => decisions.get(userId),
      set: async (userId, decision, at) => {
        decisionWrites.push({ userId, decision, at });
        decisions.set(userId, decision);
      },
    },
    requestStore: {
      list: () => [...persisted.values()],
      save: async (request) => {
        persisted.set(request.requestId, request);
      },
      remove: async (requestId) => {
        persisted.delete(requestId);
      },
    },
    ownerUserId: "owner-123",
    now: () => NOW,
  });

  return {
    decisionWrites,
    decisions,
    ownerRequests,
    persisted,
    posted,
    presentation,
    service,
  };
}

const request = {
  channelId: "dm-channel",
  pendingChannelId: "dm-channel",
  requesterUserId: "user-123",
  displayName: "ゲスト",
} as const;

test("writes allow to the DM access store when the owner approves", async () => {
  const harness = createHarness();
  await harness.service.request(request, harness.presentation);
  const pending = harness.ownerRequests[0];
  assert.ok(pending);

  const result = await harness.service.handleButton({
    customId: createDiscordDmAccessButtonId("allow", pending.requestId),
    userId: "owner-123",
  });

  assert.equal(result.kind, "decided");
  assert.deepEqual(harness.decisionWrites, [
    { userId: "user-123", decision: "allow", at: new Date(NOW) },
  ]);
  assert.equal(harness.decisions.get("user-123"), "allow");
  assert.equal(harness.persisted.size, 0);
});

test("writes deny to the DM access store when the owner rejects", async () => {
  const harness = createHarness();
  await harness.service.request(request, harness.presentation);
  const pending = harness.ownerRequests[0];
  assert.ok(pending);

  const result = await harness.service.handleButton({
    customId: createDiscordDmAccessButtonId("deny", pending.requestId),
    userId: "owner-123",
  });

  assert.equal(result.kind, "decided");
  assert.equal(harness.decisions.get("user-123"), "deny");
  assert.equal(harness.persisted.size, 0);
});

test("does not ask the owner again for a denied user", async () => {
  const harness = createHarness({ decisions: { "user-123": "deny" } });

  assert.equal(await harness.service.request(request, harness.presentation), "unavailable");

  assert.equal(harness.posted.length, 0);
  assert.equal(harness.ownerRequests.length, 0);
  assert.equal(harness.persisted.size, 0);
});

test("deduplicates a pending request for the same direct message", async () => {
  const harness = createHarness();

  assert.equal(await harness.service.request(request, harness.presentation), "requested");
  assert.equal(await harness.service.request(request, harness.presentation), "pending");

  assert.equal(harness.posted.length, 1);
  assert.equal(harness.ownerRequests.length, 1);
  assert.equal(harness.persisted.size, 1);
});

test("replaces an expired direct-message request", async () => {
  const harness = createHarness();
  await harness.service.request(request, harness.presentation);
  const first = harness.ownerRequests[0];
  assert.ok(first);

  const expired = {
    ...first,
    expiresAt: new Date(NOW - 1).toISOString(),
  };
  harness.persisted.set(first.requestId, expired);
  const restarted = new DiscordDmAccessService({
    accessStore: {
      get: (userId) => harness.decisions.get(userId),
      set: async (userId, decision) => {
        harness.decisions.set(userId, decision);
      },
    },
    requestStore: {
      list: () => [...harness.persisted.values()],
      save: async (pending) => {
        harness.persisted.set(pending.requestId, pending);
      },
      remove: async (requestId) => {
        harness.persisted.delete(requestId);
      },
    },
    ownerUserId: "owner-123",
    now: () => NOW,
  });

  assert.equal(await restarted.request(request, harness.presentation), "requested");

  assert.equal(harness.posted.length, 2);
  assert.equal(harness.ownerRequests.length, 2);
  assert.equal(harness.persisted.size, 1);
  assert.notEqual([...harness.persisted.values()][0]?.requestId, first.requestId);
});
