import assert from "node:assert/strict";
import test from "node:test";

import type { DiscordConversationKey } from "@shared/contracts/discord-conversation-key";
import type { WorkerResult } from "@shared/contracts/worker-control";
import {
  createDeferredDiscordToolPort,
  createDeferredValue,
  createDeferredWorkerOutcomes,
  type DiscordServicePort,
  type WorkerOutcomePort,
} from "./application-ports";

const conversationKey: DiscordConversationKey = { kind: "discord", channelId: "channel-1" };

test("defers a service constructed after its consumers", async () => {
  const value = createDeferredValue<{ readonly name: string }>();
  assert.equal(value.peek(), undefined);
  const ready = value.promise;
  value.resolve({ name: "later" });
  assert.equal((await ready).name, "later");
  assert.equal(value.peek()?.name, "later");
});

test("rejects an awaited deferred value that is never resolved", async () => {
  const value = createDeferredValue<{ readonly name: string }>({
    name: "Discord service",
    timeoutMs: 10,
  });

  await assert.rejects(value.promise, /Deferred Discord service was used before it was resolved/u);
  assert.equal(value.peek(), undefined);
});

test("serves later awaits after a timeout once the deferred value resolves", async () => {
  const value = createDeferredValue<{ readonly name: string }>({
    name: "Discord service",
    timeoutMs: 10,
  });

  await assert.rejects(value.promise, /Deferred Discord service was used before it was resolved/u);
  assert.throws(
    () => value.assertResolved("starting the application runtime"),
    /Deferred Discord service was not resolved before starting the application runtime/u,
  );

  value.resolve({ name: "late" });

  assert.equal((await value.promise).name, "late");
  value.assertResolved("starting the application runtime");
});

test("assertResolved fails before composition finishes and passes after resolve", () => {
  const value = createDeferredValue<{ readonly name: string }>({ name: "agent coordinator" });

  assert.throws(
    () => value.assertResolved("starting the application runtime"),
    /Deferred agent coordinator was not resolved before starting the application runtime/u,
  );
  value.resolve({ name: "later" });
  value.assertResolved("starting the application runtime");
});

test("deferred port calls reject instead of hanging when the service is never resolved", async () => {
  const service = createDeferredValue<DiscordServicePort>({
    name: "Discord service",
    timeoutMs: 10,
  });
  const port = createDeferredDiscordToolPort(service);

  await assert.rejects(
    port.getChannelLocation("channel-1"),
    /Deferred Discord service was used before it was resolved/u,
  );
});

test("worker outcomes wait for the agent coordinator bound after the worker runtime", async () => {
  const agent = createDeferredValue<WorkerOutcomePort>();
  const outcomes = createDeferredWorkerOutcomes(agent);
  const events: string[] = [];
  const result: WorkerResult = { workerId: "worker-1", status: "completed", text: "done" };

  const delivery = outcomes.deliverWorkerResult(conversationKey, "owner:owner-1", result);
  const release = outcomes.releaseWorkerSchedules({
    id: "worker-1",
    conversationKey,
    accessScope: "owner:owner-1",
    ownerFeaturesAllowed: true,
  });
  assert.equal(events.length, 0);

  agent.resolve({
    async deliverWorkerResult(key, scope, deliveredResult) {
      events.push(`result:${key.channelId}:${scope}:${deliveredResult.workerId}`);
    },
    async releaseWorkerSchedules(worker) {
      events.push(`release:${worker.id}`);
    },
  });
  await Promise.all([delivery, release]);

  assert.deepEqual(events, ["result:channel-1:owner:owner-1:worker-1", "release:worker-1"]);
});

test("discord tool calls wait for the Discord service constructed after the worker runtime", async () => {
  const service = createDeferredValue<DiscordServicePort>();
  const port = createDeferredDiscordToolPort(service);

  const location = port.getChannelLocation("channel-1");
  service.resolve({
    selfUserId: "bot-1",
    async getChannelLocation(channelId) {
      return { channelId };
    },
    async readMessage() {
      throw new Error("Discord reads are not used in this test");
    },
    async readUserProfile() {
      return undefined;
    },
    async requestSecret() {
      return { kind: "unavailable" };
    },
    async requestAuth() {
      return { kind: "unavailable" };
    },
  });

  assert.deepEqual(await location, { channelId: "channel-1" });
  assert.equal(service.peek()?.selfUserId, "bot-1");
});
