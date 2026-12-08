import assert from "node:assert/strict";
import test from "node:test";

import type { AuthRequest } from "../domain/auth-request";
import { AuthRequestService, type AuthRequestDecision } from "./auth-request-service";

const draft = {
  userId: "123",
  channelId: "channel-1",
  accessScope: "user:123" as const,
  workerId: "worker-1",
  service: "github",
  label: "GitHub",
  reason: "gh CLI のログインが必要です",
  url: "https://github.com/login/device",
  code: "WDJB-MJHT",
};

function createHarness(options: { now?: () => Date } = {}) {
  const saved = new Map<string, AuthRequest>();
  const resolved: { request: AuthRequest; outcome: AuthRequestDecision }[] = [];
  const service = new AuthRequestService({
    requests: {
      async load() {},
      list: () => [...saved.values()],
      async save(request) {
        saved.set(request.requestId, request);
      },
      async remove(requestId) {
        saved.delete(requestId);
      },
    },
    onResolved: async (request, outcome) => {
      resolved.push({ request, outcome });
    },
    ...(options.now ? { now: options.now } : {}),
  });
  return { service, saved, resolved };
}

test("creates a pending request with a normalized code", async () => {
  const { service, saved } = createHarness({
    now: () => new Date("2026-12-08T12:00:00.000Z"),
  });

  const outcome = await service.createPending({ ...draft, code: "WDJB MJHT" });

  assert.equal(outcome.kind, "requested");
  assert.equal(saved.size, 1);
  const request = [...saved.values()][0];
  assert.equal(request?.code, "WDJBMJHT");
  assert.equal(request?.expiresAt, "2026-12-08T12:15:00.000Z");
});

test("reports an invalid url instead of creating a request", async () => {
  const { service, saved } = createHarness();

  const outcome = await service.createPending({ ...draft, url: "http://github.com/login/device" });

  assert.deepEqual(outcome, { kind: "invalid", message: "The URL must use https://." });
  assert.equal(saved.size, 0);
});

test("reuses an existing pending request for the same service and worker", async () => {
  const { service } = createHarness();

  const first = await service.createPending(draft);
  const second = await service.createPending(draft);

  assert.equal(first.kind, "requested");
  assert.equal(second.kind, "pending");
  if (first.kind !== "requested" || second.kind !== "pending") return;
  assert.equal(second.request.requestId, first.request.requestId);
});

test("records the direct message so the outcome can edit it", async () => {
  const { service, saved } = createHarness();
  const created = await service.createPending(draft);
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  await service.attachMessage(created.request.requestId, "dm-channel", "dm-message");

  assert.equal(saved.get(created.request.requestId)?.dmMessageId, "dm-message");
});

test("confirms a request and notifies the worker", async () => {
  const { service, saved, resolved } = createHarness();
  const created = await service.createPending(draft);
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  const outcome = await service.decide(created.request.requestId, "123", "confirmed");

  assert.deepEqual(outcome, { kind: "confirmed" });
  assert.equal(saved.size, 0);
  assert.deepEqual(
    resolved.map((entry) => entry.outcome),
    ["confirmed"],
  );
});

test("refuses a decision from another user", async () => {
  const { service, saved, resolved } = createHarness();
  const created = await service.createPending(draft);
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  const outcome = await service.decide(created.request.requestId, "456", "cancelled");

  assert.deepEqual(outcome, { kind: "forbidden" });
  assert.equal(saved.size, 1);
  assert.equal(resolved.length, 0);
});

test("drops a request once it has expired", async () => {
  let now = new Date("2026-12-08T12:00:00.000Z");
  const { service, saved } = createHarness({ now: () => now });
  const created = await service.createPending(draft);
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  now = new Date("2026-12-08T12:16:00.000Z");

  assert.deepEqual(await service.lookupPending(created.request.requestId), { kind: "expired" });
  assert.equal(saved.size, 0);
});

test("removes expired requests on load", async () => {
  const expired: AuthRequest = {
    requestId: "request-1",
    userId: "123",
    channelId: "channel-1",
    accessScope: "user:123",
    workerId: "worker-1",
    service: "github",
    label: "GitHub",
    reason: "gh CLI のログインが必要です",
    url: "https://github.com/login/device",
    createdAt: "2026-12-08T11:00:00.000Z",
    expiresAt: "2026-12-08T11:15:00.000Z",
  };
  const { service, saved } = createHarness({
    now: () => new Date("2026-12-08T12:00:00.000Z"),
  });
  saved.set(expired.requestId, expired);

  await service.load();

  assert.equal(saved.size, 0);
});
