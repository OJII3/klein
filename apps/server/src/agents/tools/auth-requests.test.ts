import assert from "node:assert/strict";
import test from "node:test";

import { createStubExtensionToolContext } from "../../testing/test-stubs";
import type { AuthRequestIntake } from "@modules/auth-requests/ports/auth-request-service";
import type { AuthRequest, AuthRequestDraft } from "@modules/auth-requests/domain/auth-request";
import { createAuthRequestTools } from "./auth-requests";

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
  createdAt: "2026-12-08T12:00:00.000Z",
  expiresAt: "2026-12-08T12:15:00.000Z",
};

const params = {
  service: "github",
  label: "GitHub",
  reason: "gh CLI のログインが必要です",
  url: "https://github.com/login/device",
  code: "WDJB-MJHT",
};

async function execute(
  outcome: Awaited<ReturnType<AuthRequestIntake["requestAuth"]>>,
  toolParams: typeof params & { verify?: string } = params,
): Promise<{
  text: string;
  details: unknown;
  draft: AuthRequestDraft | undefined;
}> {
  let draft: AuthRequestDraft | undefined;
  const requests: AuthRequestIntake = {
    async requestAuth(received) {
      draft = received;
      return outcome;
    },
  };
  const tool = createAuthRequestTools({
    requests,
    userId: "123",
    channelId: "channel-1",
    accessScope: "user:123",
    workerId: "worker-1",
  }).find((candidate) => candidate.name === "auth_request");
  assert.ok(tool);
  const context = await createStubExtensionToolContext();
  const result = await tool.execute("tool-call", toolParams, undefined, undefined, context);
  const first = result.content[0];
  return { text: first?.type === "text" ? first.text : "", details: result.details, draft };
}

test("sends the auth step through the direct-message intake", async () => {
  const { text, details, draft } = await execute({ kind: "requested", request });

  assert.deepEqual(draft, {
    userId: "123",
    channelId: "channel-1",
    accessScope: "user:123",
    workerId: "worker-1",
    ...params,
  });
  assert.match(text, /direct message/u);
  assert.match(text, /Do not print the link or code/u);
  assert.deepEqual(details, { requestId: "request-1", status: "requested" });
});

test("tells the agent to wait for an already pending prompt", async () => {
  const { text, details } = await execute({ kind: "pending", request });

  assert.match(text, /already pending/u);
  assert.deepEqual(details, { requestId: "request-1", status: "pending" });
});

test("reports a direct message that could not be sent", async () => {
  const { text, details } = await execute({ kind: "unavailable" });

  assert.match(text, /Could not send a direct message/u);
  assert.deepEqual(details, { status: "unavailable" });
});

test("sends the verify command and says the user approves it after 完了", async () => {
  const { text, draft } = await execute(
    { kind: "requested", request },
    {
      ...params,
      verify: "gh auth status",
    },
  );

  assert.equal(draft?.verify, "gh auth status");
  assert.match(text, /完了/u);
  assert.match(text, /gh auth status/u);
  assert.match(text, /approves/u);
  assert.match(text, /your shell/u);
  assert.match(text, /whether it succeeds/u);
});

test("does not claim the completion was verified without a verify command", async () => {
  const { text } = await execute({ kind: "requested", request });

  assert.match(text, /only means they finished the browser step/u);
  assert.match(text, /before reporting success/u);
});
