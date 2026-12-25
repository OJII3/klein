import assert from "node:assert/strict";
import test from "node:test";

import type { AuthRequest, AuthVerification } from "../domain/auth-request";
import { AuthRequestService, type AuthRequestResolution } from "./auth-request-service";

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

function createHarness(
  options: {
    now?: () => Date;
    verify?: (request: AuthRequest) => Promise<AuthVerification>;
  } = {},
) {
  const saved = new Map<string, AuthRequest>();
  const resolved: { request: AuthRequest; resolution: AuthRequestResolution }[] = [];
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
    onResolved: async (request, resolution) => {
      resolved.push({ request, resolution });
    },
    ...(options.now ? { now: options.now } : {}),
    ...(options.verify ? { verify: options.verify } : {}),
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

  assert.deepEqual(outcome, { kind: "confirmed", verification: { kind: "not-configured" } });
  assert.equal(saved.size, 0);
  assert.deepEqual(
    resolved.map((entry) => entry.resolution),
    [{ kind: "confirmed", verification: { kind: "not-configured" } }],
  );
});

const verifications: AuthVerification[] = [
  { kind: "verified", output: "Logged in to github.com account octocat" },
  { kind: "failed", output: "You are not logged into any GitHub hosts." },
  { kind: "declined" },
  { kind: "not-configured" },
  { kind: "unavailable", reason: "the worker is gone" },
];

for (const verification of verifications) {
  test(`hands a ${verification.kind} verification to the worker after explicit approval`, async () => {
    const { service, resolved } = createHarness({ verify: async () => verification });
    const created = await service.createPending({ ...draft, verify: "gh auth status" });
    assert.equal(created.kind, "requested");
    if (created.kind !== "requested") return;

    const confirmed = await service.decide(created.request.requestId, "123", "confirmed");
    assert.equal(confirmed.kind, "verification-required");
    assert.equal(resolved.length, 0);

    const outcome = await service.decideVerification(created.request.requestId, "123", "run");

    assert.deepEqual(outcome, { kind: "confirmed", verification });
    assert.deepEqual(
      resolved.map((entry) => entry.resolution),
      [{ kind: "confirmed", verification }],
    );
  });
}

test("trims the verify command before running it", async () => {
  const seen: string[] = [];
  const { service } = createHarness({
    verify: async (request) => {
      seen.push(request.verify ?? "");
      return { kind: "verified", output: "ok" };
    },
  });
  const created = await service.createPending({ ...draft, verify: "  gh auth status  " });
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;
  assert.equal(created.request.verify, "gh auth status");

  await service.decide(created.request.requestId, "123", "confirmed");
  await service.decideVerification(created.request.requestId, "123", "run");

  assert.deepEqual(seen, ["gh auth status"]);
});

test("records the browser step without running verify until the user approves", async () => {
  let calls = 0;
  const { service, saved, resolved } = createHarness({
    verify: async () => {
      calls += 1;
      return { kind: "verified", output: "ok" };
    },
  });
  const created = await service.createPending({ ...draft, verify: "gh auth status" });
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  const outcome = await service.decide(created.request.requestId, "123", "confirmed");

  assert.equal(outcome.kind, "verification-required");
  assert.equal(calls, 0);
  assert.equal(saved.get(created.request.requestId)?.awaitingVerificationApproval, true);
  assert.deepEqual(resolved, []);
});

test("records a declined verification without running it", async () => {
  let calls = 0;
  const { service, saved, resolved } = createHarness({
    verify: async () => {
      calls += 1;
      return { kind: "verified", output: "ok" };
    },
  });
  const created = await service.createPending({ ...draft, verify: "gh auth status" });
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;
  await service.decide(created.request.requestId, "123", "confirmed");

  const outcome = await service.decideVerification(created.request.requestId, "123", "skip");

  assert.deepEqual(outcome, { kind: "confirmed", verification: { kind: "declined" } });
  assert.equal(calls, 0);
  assert.equal(saved.size, 0);
  assert.deepEqual(
    resolved.map((entry) => entry.resolution),
    [{ kind: "confirmed", verification: { kind: "declined" } }],
  );
});

test("refuses verification approval before the browser step is done", async () => {
  const { service } = createHarness({
    verify: async () => ({ kind: "verified", output: "ok" }),
  });
  const created = await service.createPending({ ...draft, verify: "gh auth status" });
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  assert.deepEqual(await service.decideVerification(created.request.requestId, "123", "run"), {
    kind: "missing",
  });
});

test("does not run verification when the request has no verify command", async () => {
  let calls = 0;
  const { service, resolved } = createHarness({
    verify: async () => {
      calls += 1;
      return { kind: "verified", output: "ok" };
    },
  });
  const created = await service.createPending(draft);
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  const outcome = await service.decide(created.request.requestId, "123", "confirmed");

  assert.deepEqual(outcome, { kind: "confirmed", verification: { kind: "not-configured" } });
  assert.equal(calls, 0);
  assert.deepEqual(
    resolved.map((entry) => entry.resolution),
    [{ kind: "confirmed", verification: { kind: "not-configured" } }],
  );
});

test("records the confirmation when verification itself throws", async () => {
  const { service, saved, resolved } = createHarness({
    verify: async () => {
      throw new Error("bwrap is missing");
    },
  });
  const created = await service.createPending({ ...draft, verify: "gh auth status" });
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  await service.decide(created.request.requestId, "123", "confirmed");
  const outcome = await service.decideVerification(created.request.requestId, "123", "run");

  assert.equal(outcome.kind, "confirmed");
  if (outcome.kind !== "confirmed") return;
  assert.equal(outcome.verification.kind, "unavailable");
  assert.equal(saved.size, 0);
  assert.equal(resolved.length, 1);
});

test("does not verify when the user cancels", async () => {
  let calls = 0;
  const { service, resolved } = createHarness({
    verify: async () => {
      calls += 1;
      return { kind: "verified", output: "ok" };
    },
  });
  const created = await service.createPending({ ...draft, verify: "gh auth status" });
  assert.equal(created.kind, "requested");
  if (created.kind !== "requested") return;

  const outcome = await service.decide(created.request.requestId, "123", "cancelled");

  assert.deepEqual(outcome, { kind: "cancelled" });
  assert.equal(calls, 0);
  assert.deepEqual(
    resolved.map((entry) => entry.resolution),
    [{ kind: "cancelled" }],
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
