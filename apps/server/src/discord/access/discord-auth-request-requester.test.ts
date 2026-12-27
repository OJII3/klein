import assert from "node:assert/strict";
import test from "node:test";

import type {
  AuthRequestCreationOutcome,
  AuthRequestDecision,
  AuthRequestDecisionOutcome,
  AuthRequestLifecycle,
  AuthPendingLookup,
} from "@modules/auth-requests/ports/auth-request-service";
import type {
  AuthRequest,
  AuthRequestDraft,
  AuthVerification,
} from "@modules/auth-requests/domain/auth-request";
import {
  DiscordAuthRequestRequester,
  type DiscordAuthButtonInteraction,
} from "./discord-auth-request-requester";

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
  dmChannelId: "dm-channel",
  dmMessageId: "dm-message",
};

const draft: AuthRequestDraft = {
  userId: "123",
  channelId: "channel-1",
  accessScope: "user:123",
  workerId: "worker-1",
  service: "github",
  label: "GitHub",
  reason: "gh CLI のログインが必要です",
  url: "https://github.com/login/device",
  code: "WDJB-MJHT",
};

function createHarness(
  options: {
    dmFails?: boolean;
    creation?: AuthRequestCreationOutcome;
    lookup?: AuthPendingLookup;
    decision?: AuthRequestDecisionOutcome;
    decisionError?: Error;
    verificationDecision?: AuthRequestDecisionOutcome;
    verificationError?: Error;
    onDecide?: () => Promise<void>;
    request?: AuthRequest;
  } = {},
) {
  const sent: { userId: string; payload: unknown }[] = [];
  const attached: { requestId: string; dmChannelId: string; dmMessageId: string }[] = [];
  const abandoned: string[] = [];
  const decided: { requestId: string; userId: string; decision: AuthRequestDecision }[] = [];
  const verificationDecided: {
    requestId: string;
    userId: string;
    decision: "run" | "skip";
  }[] = [];
  const edits: unknown[] = [];
  const activeRequest = options.request ?? request;

  const service: AuthRequestLifecycle = {
    async createPending() {
      return options.creation ?? { kind: "requested", request: activeRequest };
    },
    async lookupPending() {
      return options.lookup ?? { kind: "pending", request: activeRequest };
    },
    async attachMessage(requestId, dmChannelId, dmMessageId) {
      attached.push({ requestId, dmChannelId, dmMessageId });
    },
    async abandon(requestId) {
      abandoned.push(requestId);
    },
    async decide(requestId, userId, decision) {
      decided.push({ requestId, userId, decision });
      await options.onDecide?.();
      if (options.decisionError) throw options.decisionError;
      return (
        options.decision ??
        (decision === "confirmed"
          ? { kind: "confirmed", verification: { kind: "not-configured" } }
          : { kind: "cancelled" })
      );
    },
    async decideVerification(requestId, userId, decision) {
      verificationDecided.push({ requestId, userId, decision });
      await options.onDecide?.();
      if (options.verificationError) throw options.verificationError;
      return (
        options.verificationDecision ??
        (decision === "run"
          ? { kind: "confirmed", verification: { kind: "verified", output: "ok" } }
          : { kind: "confirmed", verification: { kind: "declined" } })
      );
    },
  };

  const discordClient = {
    users: {
      async fetch(id: string) {
        return {
          async send(payload: unknown) {
            if (options.dmFails) throw new Error("Cannot send messages to this user");
            sent.push({ userId: id, payload });
            return { id: "dm-message", channelId: "dm-channel" };
          },
        };
      },
    },
    channels: {
      async fetch() {
        return {
          messages: {
            async fetch() {
              return {
                async edit(payload: unknown) {
                  edits.push(payload);
                },
              };
            },
          },
        };
      },
    },
  };

  return {
    requester: new DiscordAuthRequestRequester({ client: discordClient, service }),
    sent,
    attached,
    abandoned,
    decided,
    verificationDecided,
    edits,
  };
}

function createInteraction(
  options: {
    customId?: string;
    userId?: string;
    events?: string[];
  } = {},
): {
  interaction: DiscordAuthButtonInteraction;
  replies: unknown[];
  updates: unknown[];
  editReplies: unknown[];
  deferrals: unknown[];
} {
  const replies: unknown[] = [];
  const updates: unknown[] = [];
  const editReplies: unknown[] = [];
  const deferrals: unknown[] = [];
  const interaction: DiscordAuthButtonInteraction = {
    customId: options.customId ?? "klein-auth:done:request-1",
    user: { id: options.userId ?? "123" },
    async deferUpdate() {
      deferrals.push(undefined);
      options.events?.push("defer");
      return undefined;
    },
    async editReply(payload) {
      editReplies.push(payload);
      options.events?.push("editReply");
      return undefined;
    },
    async reply(payload) {
      replies.push(payload);
      options.events?.push("reply");
      return undefined;
    },
    async update(payload) {
      updates.push(payload);
      options.events?.push("update");
      return undefined;
    },
  };
  return { interaction, replies, updates, editReplies, deferrals };
}

interface TestComponent {
  readonly type: number;
  readonly content?: string;
  readonly components?: readonly TestComponent[];
  readonly custom_id?: string;
  readonly style?: number;
  readonly url?: string;
  readonly label?: string;
  readonly accent_color?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asComponents(value: unknown): readonly TestComponent[] {
  if (!isRecord(value) || !Array.isArray(value.components)) return [];
  return value.components.filter(isRecord).map((component) => toComponent(component));
}

function toComponent(component: Record<string, unknown>): TestComponent {
  const nested = Array.isArray(component.components) ? asComponents(component) : undefined;
  return {
    type: typeof component.type === "number" ? component.type : 0,
    content: typeof component.content === "string" ? component.content : undefined,
    custom_id: typeof component.custom_id === "string" ? component.custom_id : undefined,
    style: typeof component.style === "number" ? component.style : undefined,
    url: typeof component.url === "string" ? component.url : undefined,
    label: typeof component.label === "string" ? component.label : undefined,
    accent_color: typeof component.accent_color === "number" ? component.accent_color : undefined,
    components: nested,
  };
}

function containerComponents(payload: unknown): readonly TestComponent[] {
  const sent = JSON.parse(JSON.stringify(payload)) as unknown;
  if (!isRecord(sent) || !Array.isArray(sent.components)) return [];
  return asComponents(sent.components[0]);
}

function buttons(payload: unknown): readonly TestComponent[] {
  return containerComponents(payload).flatMap((component) => component.components ?? []);
}

function messageText(payload: unknown): string {
  return containerComponents(payload)
    .filter((component) => component.type === 10)
    .map((component) => component.content ?? "")
    .join("\n");
}

function containerAccent(payload: unknown): number | undefined {
  const sent = JSON.parse(JSON.stringify(payload)) as unknown;
  if (!isRecord(sent)) return undefined;
  return asComponents(sent)[0]?.accent_color;
}

test("delivers the link and code by direct message", async () => {
  const { requester, sent, attached } = createHarness();

  const outcome = await requester.requestAuth(draft);

  assert.equal(outcome.kind, "requested");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.userId, "123");
  const text = messageText(sent[0]?.payload);
  assert.match(text, /認証のお願い/u);
  assert.match(text, /WDJB-MJHT/u);
  assert.match(text, /GitHub/u);
  const link = buttons(sent[0]?.payload).find((button) => button.style === 5);
  assert.equal(link?.url, "https://github.com/login/device");
  assert.deepEqual(
    buttons(sent[0]?.payload)
      .filter((button) => button.style !== 5)
      .map((button) => button.label),
    ["完了", "キャンセル"],
  );
  assert.deepEqual(attached, [
    { requestId: "request-1", dmChannelId: "dm-channel", dmMessageId: "dm-message" },
  ]);
});

test("reports the prompt as unavailable when the direct message fails", async () => {
  const { requester, abandoned } = createHarness({ dmFails: true });

  const outcome = await requester.requestAuth(draft);

  assert.deepEqual(outcome, { kind: "unavailable" });
  assert.deepEqual(abandoned, ["request-1"]);
});

test("redelivers a pending request that never reached the user", async () => {
  const { requester, sent } = createHarness({
    creation: { kind: "pending", request: { ...request, dmMessageId: undefined } },
  });

  const outcome = await requester.requestAuth(draft);

  assert.equal(outcome.kind, "requested");
  assert.equal(sent.length, 1);
});

test("confirms a request when the user presses 完了", async () => {
  const { requester, decided, edits } = createHarness();
  const { interaction, replies, editReplies, deferrals } = createInteraction();

  assert.equal(await requester.handleButton(interaction), true);

  assert.deepEqual(decided, [{ requestId: "request-1", userId: "123", decision: "confirmed" }]);
  assert.equal(deferrals.length, 1);
  assert.equal(replies.length, 0);
  assert.equal(editReplies.length, 1);
  assert.equal(edits.length, 1);
});

test("acknowledges the 完了 button before the verification command finishes", async () => {
  const events: string[] = [];
  let releaseVerification: (() => void) | undefined;
  const verificationGate = new Promise<void>((resolve) => {
    releaseVerification = resolve;
  });
  const { requester } = createHarness({
    async onDecide() {
      events.push("decide");
      await verificationGate;
    },
  });
  const { interaction, editReplies } = createInteraction({ events });

  const handling = requester.handleButton(interaction);
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

  assert.deepEqual(events, ["defer", "decide"]);
  assert.equal(editReplies.length, 0);

  releaseVerification?.();
  assert.equal(await handling, true);

  assert.deepEqual(events, ["defer", "decide", "editReply"]);
  assert.equal(editReplies.length, 1);
});

test("reports a failed decision through the deferred reply", async () => {
  const events: string[] = [];
  const { requester } = createHarness({ decisionError: new Error("verification failed") });
  const { interaction, replies, editReplies } = createInteraction({ events });

  assert.equal(await requester.handleButton(interaction), true);

  assert.deepEqual(events, ["defer", "editReply"]);
  assert.equal(replies.length, 0);
  assert.equal(editReplies.length, 1);
  assert.match(JSON.stringify(editReplies), /記録できませんでした/u);
});

test("reports the login as verified when the verification command succeeds", async () => {
  const verification: AuthVerification = {
    kind: "verified",
    output: "Logged in to github.com account octocat (keyring)",
  };
  const { requester, edits } = createHarness({
    decision: { kind: "confirmed", verification },
  });
  const { interaction, editReplies } = createInteraction();

  assert.equal(await requester.handleButton(interaction), true);

  assert.match(JSON.stringify(editReplies), /認証を確認しました/u);
  assert.match(JSON.stringify(edits), /認証を確認しました/u);
  assert.equal(containerAccent(editReplies[0]), 0x57f287);
  assert.equal(containerAccent(edits[0]), 0x57f287);
  assert.doesNotMatch(JSON.stringify([editReplies, edits]), /octocat/u);
});

test("shows the verification command in the request and asks for explicit approval after 完了", async () => {
  const withVerify: AuthRequest = { ...request, verify: "gh auth status" };
  const { requester, sent, edits } = createHarness({
    request: withVerify,
    decision: { kind: "verification-required", request: withVerify },
  });

  await requester.requestAuth(draft);
  assert.match(messageText(sent[0]?.payload), /gh auth status/u);
  assert.match(messageText(sent[0]?.payload), /改めて確認します/u);

  const { interaction, editReplies } = createInteraction();
  assert.equal(await requester.handleButton(interaction), true);
  assert.match(JSON.stringify(editReplies), /DMで確認コマンドを実行するか選んでください/u);
  assert.match(messageText(edits.at(-1)), /gh auth status/u);
  assert.match(messageText(edits.at(-1)), /Klein の worker のシェル/u);
  assert.deepEqual(
    buttons(edits.at(-1))
      .map((button) => button.label)
      .filter((label) => label !== undefined),
    ["実行する", "実行しない"],
  );
  assert.ok(
    buttons(edits.at(-1)).some((button) => button.custom_id === "klein-auth:verify:request-1"),
  );
  assert.ok(
    buttons(edits.at(-1)).some((button) => button.custom_id === "klein-auth:skip:request-1"),
  );
});

test("runs verification only after the user presses the approval button", async () => {
  const withVerify: AuthRequest = { ...request, verify: "gh auth status" };
  const { requester, verificationDecided, edits } = createHarness({ request: withVerify });
  const { interaction, editReplies } = createInteraction({
    customId: "klein-auth:verify:request-1",
  });

  assert.equal(await requester.handleButton(interaction), true);

  assert.deepEqual(verificationDecided, [
    { requestId: "request-1", userId: "123", decision: "run" },
  ]);
  assert.match(JSON.stringify(editReplies), /認証を確認しました/u);
  assert.match(JSON.stringify(edits), /認証を確認しました/u);
});

test("records a declined verification when the user presses 実行しない", async () => {
  const withVerify: AuthRequest = { ...request, verify: "gh auth status" };
  const { requester, verificationDecided, edits } = createHarness({ request: withVerify });
  const { interaction, editReplies } = createInteraction({
    customId: "klein-auth:skip:request-1",
  });

  assert.equal(await requester.handleButton(interaction), true);

  assert.deepEqual(verificationDecided, [
    { requestId: "request-1", userId: "123", decision: "skip" },
  ]);
  assert.match(JSON.stringify(editReplies), /確認コマンドは実行していません/u);
  assert.match(JSON.stringify(edits), /確認コマンドは実行していない/u);
});

test("says the completion is unconfirmed when the verification command fails", async () => {
  const verification: AuthVerification = {
    kind: "failed",
    output: "You are not logged into any GitHub hosts.",
  };
  const { requester, edits } = createHarness({
    decision: { kind: "confirmed", verification },
  });
  const { interaction, editReplies } = createInteraction();

  assert.equal(await requester.handleButton(interaction), true);

  assert.match(JSON.stringify(editReplies), /完了は受け付けましたが、まだ確認できません/u);
  assert.match(JSON.stringify(edits), /完了は受け付けましたが、まだ確認できません/u);
  assert.equal(containerAccent(editReplies[0]), 0xfee75c);
  assert.equal(containerAccent(edits[0]), 0xfee75c);
  assert.doesNotMatch(JSON.stringify([editReplies, edits]), /not logged into/u);
});

test("says nothing was verified when no verification command was configured", async () => {
  const { requester, edits } = createHarness();
  const { interaction, editReplies } = createInteraction();

  assert.equal(await requester.handleButton(interaction), true);

  assert.match(JSON.stringify(editReplies), /確認は行っていません/u);
  assert.match(JSON.stringify(edits), /確認は行っていない/u);
  assert.equal(containerAccent(editReplies[0]), 0x747f8d);
  assert.equal(containerAccent(edits[0]), 0x747f8d);
});

test("cancels a request when the user presses キャンセル", async () => {
  const { requester, decided } = createHarness();
  const { interaction, replies, deferrals } = createInteraction({
    customId: "klein-auth:cancel:request-1",
  });

  assert.equal(await requester.handleButton(interaction), true);

  assert.deepEqual(decided, [{ requestId: "request-1", userId: "123", decision: "cancelled" }]);
  assert.equal(deferrals.length, 0);
  assert.equal(replies.length, 1);
});

test("ignores buttons that belong to other features", async () => {
  const { requester, decided } = createHarness();
  const { interaction } = createInteraction({ customId: "klein-secret:input:request-1" });

  assert.equal(await requester.handleButton(interaction), false);
  assert.equal(decided.length, 0);
});

test("refuses a button pressed by another user", async () => {
  const { requester, decided } = createHarness();
  const { interaction, replies } = createInteraction({ userId: "456" });

  assert.equal(await requester.handleButton(interaction), true);

  assert.equal(decided.length, 0);
  assert.match(JSON.stringify(replies), /本人だけです/u);
});

test("explains that an expired request cannot be answered", async () => {
  const { requester } = createHarness({ lookup: { kind: "expired" } });
  const { interaction, replies } = createInteraction();

  assert.equal(await requester.handleButton(interaction), true);

  assert.match(JSON.stringify(replies), /期限切れ/u);
});
