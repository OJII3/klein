import assert from "node:assert/strict";
import test from "node:test";

import pino from "pino";

import type { SlackMessage } from "../domain/slack-message";
import type {
  SlackApi,
  SlackAuthIdentity,
  SlackPostThreadReplyInput,
  SlackPostedMessage,
} from "../ports/slack-api";
import { SlackSocketModeGateway, type SlackSocket } from "./slack-socket-mode-gateway";

const SELF_USER_ID = "USELF";
const OTHER_USER_ID = "UOTHER";

type SocketListener = (event: { readonly code: number; readonly data: unknown }) => void;

class FakeSlackSocket implements SlackSocket {
  static readonly OPEN = 1;
  readyState = 0;
  readonly sent: string[] = [];
  private readonly listeners = new Map<string, SocketListener[]>();
  private readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(
    type: "open" | "error" | "close" | "message",
    listener: SocketListener,
    _options?: { once?: boolean },
  ): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code = 1000, _reason?: string): void {
    this.readyState = 3;
    this.emit("close", { code, data: undefined });
  }

  open(): void {
    this.readyState = FakeSlackSocket.OPEN;
    this.emit("open", { code: 0, data: undefined });
  }

  message(frame: unknown): void {
    this.emit("message", { code: 0, data: JSON.stringify(frame) });
  }

  serverClose(code = 1006): void {
    this.readyState = 3;
    this.emit("close", { code, data: undefined });
  }

  get requestedUrl(): string {
    return this.url;
  }

  private emit(type: string, event: { code: number; data: unknown }): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

class FakeSlackApi implements SlackApi {
  readonly replyInputs: SlackPostThreadReplyInput[] = [];
  openedConnections = 0;

  async authTest(): Promise<SlackAuthIdentity> {
    return { userId: SELF_USER_ID, teamId: "T1" };
  }

  async openSocketModeConnection(): Promise<string> {
    this.openedConnections += 1;
    return "wss://slack.example.test/link";
  }

  async postThreadReply(input: SlackPostThreadReplyInput): Promise<SlackPostedMessage> {
    this.replyInputs.push(input);
    return { channelId: input.channelId, ts: "1700000000.000001" };
  }
}

function messageEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "message",
    channel: "C1",
    channel_type: "channel",
    ts: "1700000000.000100",
    text: `<@${SELF_USER_ID}> hello`,
    user: OTHER_USER_ID,
    user_profile: { display_name: "Other" },
    ...overrides,
  };
}

function envelope(event: Record<string, unknown>, envelopeId = "env-1"): Record<string, unknown> {
  return {
    type: "events_api",
    envelope_id: envelopeId,
    payload: { type: "event_callback", event },
  };
}

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  assert.fail(`Timed out waiting for ${label}`);
}

async function startGateway(): Promise<{
  api: FakeSlackApi;
  gateway: SlackSocketModeGateway;
  messages: SlackMessage[];
  socket: FakeSlackSocket;
}> {
  const api = new FakeSlackApi();
  const messages: SlackMessage[] = [];
  let socket: FakeSlackSocket | undefined;
  const gateway = new SlackSocketModeGateway({
    api,
    logger: pino({ level: "silent" }),
    createSocket: (url) => {
      socket = new FakeSlackSocket(url);
      return socket;
    },
  });

  const starting = gateway.start(async (message) => {
    messages.push(message);
  });
  await waitFor(() => socket !== undefined, "the Socket Mode socket");
  assert.ok(socket);
  socket.open();
  await starting;

  return { api, gateway, messages, socket };
}

test("acknowledges events_api envelopes before handling the event", async () => {
  const { socket } = await startGateway();

  socket.message(envelope(messageEvent(), "env-ack"));

  assert.deepEqual(JSON.parse(socket.sent[0] ?? "{}"), { envelope_id: "env-ack" });
});

test("ignores messages sent by the configured user", async () => {
  const { messages, socket } = await startGateway();

  socket.message(envelope(messageEvent({ user: SELF_USER_ID, text: "my own message" })));
  await flush();

  assert.deepEqual(messages, []);
});

test("ignores bot messages even when they mention the user", async () => {
  const { messages, socket } = await startGateway();

  socket.message(envelope(messageEvent({ bot_id: "B1", subtype: "bot_message" })));
  await flush();

  assert.deepEqual(messages, []);
});

test("replies to direct messages", async () => {
  const { messages, socket } = await startGateway();

  socket.message(envelope(messageEvent({ channel: "D1", channel_type: "im", text: "hello" })));

  await waitFor(() => messages.length === 1, "a direct message");
  assert.equal(messages[0]?.channelId, "D1");
  assert.equal(messages[0]?.channelType, "im");
  assert.equal(messages[0]?.content, "hello");
  assert.equal(messages[0]?.mentionsSelf, false);
});

test("accepts mentions in channels and group messages", async () => {
  const { messages, socket } = await startGateway();

  socket.message(envelope(messageEvent({ ts: "1700000000.000101" })));
  await waitFor(() => messages.length === 1, "a channel mention");

  socket.message(
    envelope(
      messageEvent({ channel: "G1", channel_type: "mpim", ts: "1700000000.000102" }),
      "env-2",
    ),
  );
  await waitFor(() => messages.length === 2, "a group direct message");

  assert.deepEqual(
    messages.map((message) => message.channelType),
    ["channel", "mpim"],
  );
});

test("ignores channel messages that do not mention the user", async () => {
  const { messages, socket } = await startGateway();

  socket.message(envelope(messageEvent({ text: "hello everyone" })));
  await flush();

  assert.deepEqual(messages, []);
});

test("deduplicates messages ignored by the ingest rules", async () => {
  const { messages, socket } = await startGateway();

  socket.message(
    envelope(messageEvent({ subtype: "message_changed", text: `<@${SELF_USER_ID}> edited` })),
  );
  await flush();
  assert.deepEqual(messages, []);

  socket.message(envelope(messageEvent({ ts: "1700000000.000103" }), "env-3"));
  await waitFor(() => messages.length === 1, "a normal mention");
});
