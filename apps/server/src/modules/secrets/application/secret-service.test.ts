import assert from "node:assert/strict";
import test from "node:test";

import type { SecretSummary, SecretValues } from "../domain/secret";
import type { SecretRequest } from "../domain/secret-request";
import type { SecretSaveInput, SecretStore } from "../ports/secret-store";
import type { SecretRequestStore } from "../ports/secret-request-store";
import { SecretService, type SecretSiteLoginIntake } from "./secret-service";

class MemoryRequestStore implements SecretRequestStore {
  readonly requests = new Map<string, SecretRequest>();

  async load(): Promise<void> {}

  list(): readonly SecretRequest[] {
    return [...this.requests.values()];
  }

  async save(request: SecretRequest): Promise<void> {
    this.requests.set(request.requestId, request);
  }

  async remove(requestId: string): Promise<void> {
    this.requests.delete(requestId);
  }
}

class MemorySecretStore implements SecretStore {
  readonly saved: { userId: string; input: SecretSaveInput }[] = [];

  async save(userId: string, input: SecretSaveInput): Promise<SecretSummary> {
    this.saved.push({ userId, input });
    return {
      service: input.service,
      label: input.label,
      fields: input.fields,
      allowedCommands: input.allowedCommands,
      updatedAt: input.updatedAt,
    };
  }

  async read(): Promise<SecretValues | undefined> {
    return undefined;
  }

  async list(): Promise<readonly SecretSummary[]> {
    return [];
  }

  async delete(): Promise<boolean> {
    return true;
  }
}

const draft = {
  userId: "123",
  channelId: "channel-1",
  accessScope: "user:123" as const,
  workerId: "worker-1",
  service: "github",
  label: "GitHub",
  reason: "Issueを確認するため",
  fields: [{ key: "token", label: "トークン", env: "GH_TOKEN" }],
  allowedCommands: ["gh auth status"],
};

function createHarness(
  now = new Date("2026-11-22T00:00:00.000Z"),
  siteLogin?: SecretSiteLoginIntake,
) {
  const requests = new MemoryRequestStore();
  const secrets = new MemorySecretStore();
  const resolved: { request: SecretRequest; outcome: "saved" | "cancelled" }[] = [];
  const service = new SecretService({
    secrets,
    requests,
    ...(siteLogin ? { siteLogin } : {}),
    now: () => now,
    onResolved: async (request, outcome) => {
      resolved.push({ request, outcome });
    },
  });
  return { service, requests, secrets, resolved, now };
}

test("requests once and saves submitted values for the linked user", async () => {
  const harness = createHarness();
  const first = await harness.service.createPending(draft);
  assert.equal(first.kind, "requested");
  if (first.kind !== "requested") assert.fail("expected a requested outcome");

  const duplicate = await harness.service.createPending(draft);
  assert.equal(duplicate.kind, "pending");
  if (duplicate.kind !== "pending") assert.fail("expected a pending outcome");
  assert.equal(duplicate.request.requestId, first.request.requestId);

  const outcome = await harness.service.complete(first.request.requestId, "123", {
    token: "secret-token",
  });
  assert.equal(outcome.kind, "saved");
  assert.deepEqual(harness.secrets.saved, [
    {
      userId: "123",
      input: {
        service: "github",
        label: "GitHub",
        fields: [{ key: "token", label: "トークン", env: "GH_TOKEN" }],
        allowedCommands: ["gh auth status"],
        values: { token: "secret-token" },
        updatedAt: "2026-11-22T00:00:00.000Z",
      },
    },
  ]);
  assert.equal(harness.requests.list().length, 0);
  assert.deepEqual(harness.resolved, [{ request: first.request, outcome: "saved" }]);
});

test("routes site login fields to the login intake instead of the shell secret store", async () => {
  const captured: {
    readonly userId: string;
    readonly service: string;
    readonly values: Readonly<Record<string, string>>;
    readonly updatedAt: string;
  }[] = [];
  const siteLogin: SecretSiteLoginIntake = {
    claims: (fields) => fields.some((field) => field.key === "loginUrl"),
    async save(request, values, updatedAt) {
      captured.push({
        userId: request.userId,
        service: request.service,
        values,
        updatedAt,
      });
      return true;
    },
  };
  const harness = createHarness(undefined, siteLogin);
  const requested = await harness.service.createPending({
    ...draft,
    service: "example",
    label: "Example login",
    fields: [
      { key: "loginUrl", label: "Login URL" },
      { key: "username", label: "Username" },
      { key: "password", label: "Password" },
    ],
  });
  if (requested.kind !== "requested") assert.fail("expected a requested outcome");

  const outcome = await harness.service.complete(requested.request.requestId, "123", {
    loginUrl: "https://example.com/login",
    username: "alice",
    password: "correct horse battery staple",
  });

  assert.equal(outcome.kind, "saved");
  assert.deepEqual(harness.secrets.saved, []);
  assert.deepEqual(captured, [
    {
      userId: "123",
      service: "example",
      values: {
        loginUrl: "https://example.com/login",
        username: "alice",
        password: "correct horse battery staple",
      },
      updatedAt: "2026-11-22T00:00:00.000Z",
    },
  ]);
  assert.equal(harness.requests.list().length, 0);
  assert.deepEqual(harness.resolved, [{ request: requested.request, outcome: "saved" }]);
});

test("keeps the request when the login intake rejects invalid fields", async () => {
  const siteLogin: SecretSiteLoginIntake = {
    claims: () => true,
    async save() {
      return false;
    },
  };
  const harness = createHarness(undefined, siteLogin);
  const requested = await harness.service.createPending({
    ...draft,
    fields: [
      { key: "loginUrl", label: "Login URL" },
      { key: "username", label: "Username" },
      { key: "password", label: "Password" },
    ],
  });
  if (requested.kind !== "requested") assert.fail("expected a requested outcome");

  const outcome = await harness.service.complete(requested.request.requestId, "123", {
    loginUrl: "not a url",
    username: "alice",
    password: "secret",
  });

  assert.equal(outcome.kind, "invalid");
  assert.equal(harness.requests.list().length, 1);
  assert.deepEqual(harness.resolved, []);
});

test("requires an approved command scope for shell secrets but not for site logins", async () => {
  const harness = createHarness();
  const missing = await harness.service.createPending({ ...draft, allowedCommands: [] });
  assert.deepEqual(missing, {
    kind: "invalid",
    message: "At least one allowed command is required.",
  });

  const siteLogin = createHarness(undefined, {
    claims: (fields) => fields.some((field) => field.key === "loginUrl"),
    async save() {
      return true;
    },
  });
  const requested = await siteLogin.service.createPending({
    ...draft,
    allowedCommands: [],
    fields: [
      { key: "loginUrl", label: "Login URL" },
      { key: "username", label: "Username" },
      { key: "password", label: "Password" },
    ],
  });
  assert.equal(requested.kind, "requested");
});

test("allows different workers to request the same service", async () => {
  const harness = createHarness();
  const first = await harness.service.createPending(draft);
  const second = await harness.service.createPending({
    ...draft,
    workerId: "worker-2",
    channelId: "channel-2",
  });

  assert.equal(first.kind, "requested");
  assert.equal(second.kind, "requested");
  if (first.kind !== "requested" || second.kind !== "requested") {
    assert.fail("expected both requests to be created");
  }
  assert.notEqual(first.request.requestId, second.request.requestId);
  assert.equal(harness.requests.list().length, 2);
});

test("replaces a pending request when the requested command scope changes", async () => {
  const harness = createHarness();
  const first = await harness.service.createPending(draft);
  if (first.kind !== "requested") assert.fail("expected a requested outcome");

  const updated = await harness.service.createPending({
    ...draft,
    allowedCommands: ["gh auth status", "gh api"],
  });
  assert.equal(updated.kind, "requested");
  if (updated.kind !== "requested") assert.fail("expected a requested outcome");
  assert.notEqual(updated.request.requestId, first.request.requestId);
  assert.deepEqual(updated.request.allowedCommands, ["gh auth status", "gh api"]);
  assert.deepEqual(
    harness.requests.list().map((request) => request.requestId),
    [updated.request.requestId],
  );
});

test("drops legacy pending requests that cannot be completed without an approved scope", async () => {
  const siteLogin: SecretSiteLoginIntake = {
    claims: (fields) => fields.some((field) => field.key === "loginUrl"),
    async save() {
      return true;
    },
  };
  const harness = createHarness(undefined, siteLogin);
  const legacyShell: SecretRequest = {
    requestId: "legacy-shell",
    userId: "123",
    channelId: "channel-1",
    accessScope: "user:123",
    workerId: "worker-1",
    service: "github",
    label: "GitHub",
    reason: "legacy",
    fields: [{ key: "token", label: "トークン" }],
    allowedCommands: [],
    createdAt: "2026-11-21T23:00:00.000Z",
    expiresAt: "2026-11-22T00:15:00.000Z",
  };
  const legacyLogin: SecretRequest = {
    ...legacyShell,
    requestId: "legacy-login",
    service: "example",
    fields: [
      { key: "loginUrl", label: "Login URL" },
      { key: "username", label: "Username" },
      { key: "password", label: "Password" },
    ],
  };
  await harness.requests.save(legacyShell);
  await harness.requests.save(legacyLogin);

  await harness.service.load();

  assert.deepEqual(
    harness.requests.list().map((request) => request.requestId),
    ["legacy-login"],
  );
});

test("allows only the requested user to complete or cancel", async () => {
  const harness = createHarness();
  const requested = await harness.service.createPending(draft);
  if (requested.kind !== "requested") assert.fail("expected a requested outcome");

  assert.equal(
    (await harness.service.complete(requested.request.requestId, "456", { token: "x" })).kind,
    "forbidden",
  );
  assert.equal(
    (await harness.service.cancel(requested.request.requestId, "456")).kind,
    "forbidden",
  );
  assert.equal(harness.requests.list().length, 1);

  assert.equal(
    (await harness.service.cancel(requested.request.requestId, "123")).kind,
    "cancelled",
  );
  assert.deepEqual(harness.resolved, [{ request: requested.request, outcome: "cancelled" }]);
});

test("rejects reserved environment aliases", async () => {
  const harness = createHarness();
  const outcome = await harness.service.createPending({
    ...draft,
    fields: [{ key: "token", label: "トークン", env: "PATH" }],
  });

  assert.equal(outcome.kind, "invalid");
  assert.match(outcome.kind === "invalid" ? outcome.message : "", /reserved/u);
});

test("deletes secrets through the store", async () => {
  const harness = createHarness();
  assert.equal(await harness.service.delete("123", "github"), true);
});

test("expires a request before it can be completed", async () => {
  const now = new Date("2026-11-22T00:00:00.000Z");
  const harness = createHarness(now);
  const requested = await harness.service.createPending({ ...draft, expiresInMinutes: 1 });
  if (requested.kind !== "requested") assert.fail("expected a requested outcome");

  now.setTime(Date.parse("2026-11-22T00:01:01.000Z"));
  assert.equal(
    (await harness.service.complete(requested.request.requestId, "123", { token: "x" })).kind,
    "expired",
  );
  assert.equal(harness.requests.list().length, 0);
});

test("rejects values that do not match the request and mismatched scopes", async () => {
  const harness = createHarness();
  const mismatched = await harness.service.createPending({ ...draft, accessScope: "user:456" });
  assert.equal(mismatched.kind, "invalid");

  const requested = await harness.service.createPending({
    ...draft,
    fields: [
      { key: "token", label: "トークン" },
      { key: "username", label: "ユーザー名" },
    ],
  });
  if (requested.kind !== "requested") assert.fail("expected a requested outcome");

  assert.equal(
    (await harness.service.complete(requested.request.requestId, "123", { token: "x" })).kind,
    "invalid",
  );
  assert.equal(
    (
      await harness.service.complete(requested.request.requestId, "123", {
        token: "",
        username: "octocat",
      })
    ).kind,
    "invalid",
  );
  assert.equal(harness.requests.list().length, 1);
});

test("reports missing and expired requests", async () => {
  const now = new Date("2026-11-22T00:00:00.000Z");
  const harness = createHarness(now);
  const requested = await harness.service.createPending({ ...draft, expiresInMinutes: 1 });
  if (requested.kind !== "requested") assert.fail("expected a requested outcome");
  await harness.requests.remove("missing");

  assert.equal((await harness.service.lookupPending("missing")).kind, "missing");
  now.setTime(Date.parse("2026-11-22T00:02:00.000Z"));
  assert.equal((await harness.service.lookupPending(requested.request.requestId)).kind, "expired");
});
