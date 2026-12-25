import assert from "node:assert/strict";
import test from "node:test";

import type { AuthRequest, AuthVerification } from "../domain/auth-request";
import {
  formatCancelledAuthRequest,
  formatConfirmedAuthRequest,
} from "./auth-request-worker-message";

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
  verify: "gh auth status",
  createdAt: "2026-12-08T12:00:00.000Z",
  expiresAt: "2026-12-08T12:15:00.000Z",
};

test("tells the worker the login is verified and shows the command output", () => {
  const message = formatConfirmedAuthRequest(request, {
    kind: "verified",
    output: "Logged in to github.com account octocat",
  });

  assert.match(message, /marked done by the user/u);
  assert.match(message, /`gh auth status` succeeds now/u);
  assert.match(message, /Logged in to github\.com account octocat/u);
  assert.match(message, /continue/u);
});

test("forbids reporting success when the verification still fails", () => {
  const message = formatConfirmedAuthRequest(request, {
    kind: "failed",
    output: "You are not logged into any GitHub hosts.",
  });

  assert.match(message, /marked done by the user/u);
  assert.match(message, /`gh auth status` still fails/u);
  assert.match(message, /You are not logged into any GitHub hosts\./u);
  assert.match(message, /Do not report success/u);
  assert.match(message, /new auth_request/u);
  assert.doesNotMatch(message, /continue/iu);
});

test("says nothing was checked when no verify command was configured", () => {
  const message = formatConfirmedAuthRequest(request, { kind: "not-configured" });

  assert.match(message, /marked done by the user/u);
  assert.match(message, /nothing was checked/u);
  assert.match(message, /read-only command/u);
  assert.doesNotMatch(message, /succeeds now/u);
});

test("says nothing was checked when the user declined the verification command", () => {
  const message = formatConfirmedAuthRequest(request, { kind: "declined" });

  assert.match(message, /marked done by the user/u);
  assert.match(message, /declined to run `gh auth status`/u);
  assert.match(message, /nothing was checked/u);
  assert.match(message, /read-only command/u);
});

test("says verification could not run and asks for a real check", () => {
  const unavailable: AuthVerification = {
    kind: "unavailable",
    reason: "the worker that asked for this login is no longer running",
  };

  const message = formatConfirmedAuthRequest(request, unavailable);

  assert.match(message, /marked done by the user/u);
  assert.match(message, /no longer running/u);
  assert.match(message, /read-only command/u);
  assert.doesNotMatch(message, /succeeds now/u);
});

test("reports a cancellation without claiming anything was verified", () => {
  const message = formatCancelledAuthRequest(request);

  assert.match(message, /dismissed by the user/u);
  assert.match(message, /auth_request again/u);
  assert.doesNotMatch(message, /succeeds now/u);
});
