import assert from "node:assert/strict";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import test from "node:test";

import { createTempDir } from "../../../testing/temp-dir";
import type { AuthRequest } from "../domain/auth-request";
import { FileAuthRequestStore } from "./file-auth-request-store";

const request: AuthRequest = {
  requestId: "request-1",
  userId: "123",
  channelId: "channel-1",
  accessScope: "user:123",
  workerId: "worker-1",
  service: "github",
  label: "GitHub",
  reason: "gh CLI のログインが必要です",
  url: "https://github.com/login/device",
  code: "WDJB-MJHT",
  verify: "gh auth status",
  awaitingVerificationApproval: true,
  createdAt: "2026-12-08T12:00:00.000Z",
  expiresAt: "2026-12-08T12:15:00.000Z",
};

test("persists pending auth prompts across restarts", async () => {
  await using temp = await createTempDir("klein-auth-requests-");
  const path = `${temp.path}/auth-requests.json`;
  const store = new FileAuthRequestStore(path);

  await store.save(request);

  const restarted = new FileAuthRequestStore(path);
  await restarted.load();
  assert.deepEqual(restarted.list(), [request]);

  if (process.platform !== "win32") {
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  }

  await restarted.remove("request-1");
  assert.deepEqual(restarted.list(), []);

  const reloaded = new FileAuthRequestStore(path);
  await reloaded.load();
  assert.deepEqual(reloaded.list(), []);
});

test("drops entries whose access scope is unreadable", async () => {
  await using temp = await createTempDir("klein-auth-requests-");
  const path = `${temp.path}/auth-requests.json`;
  await writeFile(
    path,
    `${JSON.stringify({ requests: [{ ...request, accessScope: "nobody" }] }, undefined, 2)}\n`,
    "utf8",
  );

  const store = new FileAuthRequestStore(path);
  await store.load();

  assert.deepEqual(store.list(), []);
});

test("quarantines a file that does not match the schema", async () => {
  await using temp = await createTempDir("klein-auth-requests-");
  const path = `${temp.path}/auth-requests.json`;
  await writeFile(path, `${JSON.stringify({ requests: [{ requestId: "x" }] })}\n`, "utf8");

  const store = new FileAuthRequestStore(path);
  await store.load();

  assert.deepEqual(store.list(), []);
  assert.match(
    (await readdir(`${temp.path}/corrupt`))[0] ?? "",
    /auth-requests\.json\..*\.corrupt$/u,
  );
});

test("never writes a credential-shaped field", async () => {
  await using temp = await createTempDir("klein-auth-requests-");
  const path = `${temp.path}/auth-requests.json`;
  const store = new FileAuthRequestStore(path);

  await store.save(request);

  const raw = await readFile(path, "utf8");
  assert.doesNotMatch(raw, /password|token|secret/iu);
});
