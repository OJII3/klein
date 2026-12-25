import assert from "node:assert/strict";
import test from "node:test";

import type { SecretRequest } from "../domain/secret-request";
import { formatSecretResolutionMessage } from "./secret-worker-message";

const request: SecretRequest = {
  requestId: "request-1",
  userId: "user-1",
  channelId: "channel-1",
  accessScope: "user:user-1",
  workerId: "worker-1",
  service: "example",
  label: "Example login",
  reason: "needed",
  fields: [{ key: "password", label: "Password" }],
  allowedCommands: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: "2026-01-01T01:00:00.000Z",
};

test("formats a saved secret resolution", () => {
  assert.equal(
    formatSecretResolutionMessage(request, "saved", false),
    'Secret "Example login" (example) was saved. Use secret_list to confirm it and secret_run to use it.',
  );
});

test("formats a saved site login resolution", () => {
  assert.equal(
    formatSecretResolutionMessage(request, "saved", true),
    'Login "Example login" (example) was saved. Use site_login to use it; the credentials stay out of shell commands and this conversation.',
  );
});

test("formats a cancelled secret resolution", () => {
  assert.equal(
    formatSecretResolutionMessage(request, "cancelled", false),
    'Secret "Example login" (example) input was cancelled. Use secret_request to ask again if needed.',
  );
});
