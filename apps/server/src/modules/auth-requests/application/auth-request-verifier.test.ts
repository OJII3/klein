import assert from "node:assert/strict";
import test from "node:test";

import { ShellCommandTimeoutError } from "@shared/kernel/shell-command-error";

import type { AuthRequest } from "../domain/auth-request";
import { createAuthRequestVerifier } from "./auth-request-verifier";

const request: AuthRequest = {
  requestId: "request-1",
  userId: "user-1",
  channelId: "channel-1",
  accessScope: "user:user-1",
  workerId: "worker-1",
  service: "example",
  label: "Example login",
  reason: "needed",
  url: "https://example.com/login",
  verify: "check-login",
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: "2026-01-01T01:00:00.000Z",
};

test("reports not-configured when no verify command is set", async () => {
  const verify = createAuthRequestVerifier({ getWorkerCommandRunner: () => undefined });
  assert.deepEqual(await verify({ ...request, verify: undefined }), { kind: "not-configured" });
});

test("reports unavailable when the worker runner is gone", async () => {
  const verify = createAuthRequestVerifier({ getWorkerCommandRunner: () => undefined });
  assert.deepEqual(await verify(request), {
    kind: "unavailable",
    reason: "the worker that asked for this login is no longer running",
  });
});

test("reports verified and failed from the exit code", async () => {
  const verified = createAuthRequestVerifier({
    getWorkerCommandRunner: () => async () => ({ exitCode: 0, output: "ok" }),
  });
  assert.deepEqual(await verified(request), { kind: "verified", output: "ok" });

  const failed = createAuthRequestVerifier({
    getWorkerCommandRunner: () => async () => ({ exitCode: 1, output: "no" }),
  });
  assert.deepEqual(await failed(request), { kind: "failed", output: "no" });
});

test("reports a timeout separately from other failures", async () => {
  const timedOut = createAuthRequestVerifier({
    getWorkerCommandRunner: () => async () => {
      throw new ShellCommandTimeoutError(20);
    },
  });
  assert.deepEqual(await timedOut(request), {
    kind: "unavailable",
    reason: "the command did not finish within 20 seconds",
  });

  const broken = createAuthRequestVerifier({
    getWorkerCommandRunner: () => async () => {
      throw new Error("spawn failed");
    },
  });
  assert.deepEqual(await broken(request), {
    kind: "unavailable",
    reason: "the command could not be run in the worker's shell",
  });
});
