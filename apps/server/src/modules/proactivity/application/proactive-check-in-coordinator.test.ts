import assert from "node:assert/strict";
import { join } from "node:path";

import { test } from "bun:test";

import { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import { createTempDir } from "../../../testing/temp-dir";

import { FileProactiveCheckInStateStore } from "../infrastructure/file-proactive-check-in-state-store";
import {
  ProactiveCheckInCoordinator,
  type BotSelfChannel,
  type ProactiveCheckInPrompt,
} from "./proactive-check-in-coordinator";
import type { ResolvedCheckInConfig } from "./proactive-check-in-config";

const DEFAULT_CONFIG: ResolvedCheckInConfig = {
  enabled: true,
  times: ["08:30", "21:30"],
  quietHours: { start: "23:00", end: "07:00" },
  maxPerDay: 2,
};

const JST = "+09:00";

function jst(value: string): number {
  return Date.parse(`${value}${JST}`);
}

interface Harness {
  readonly coordinator: ProactiveCheckInCoordinator;
  readonly createCoordinator: (
    overrides?: Partial<ResolvedCheckInConfig>,
    operatingState?: DiscordOperatingState,
  ) => ProactiveCheckInCoordinator;
  readonly events: ProactiveCheckInPrompt[];
  readonly channelRequests: string[];
  readonly stateStore: FileProactiveCheckInStateStore;
  readonly stateFilePath: string;
}

async function withHarness(
  run: (harness: Harness) => Promise<void>,
  options: {
    readonly config?: Partial<ResolvedCheckInConfig>;
    readonly channelId?: string | null;
    readonly now?: number;
    readonly listBotChannels?: () => Promise<readonly BotSelfChannel[]> | readonly BotSelfChannel[];
  } = {},
): Promise<void> {
  await using temp = await createTempDir("klein-proactive-check-in-");
  const stateFilePath = join(temp.path, "proactive", "check-ins.json");
  const stateStore = new FileProactiveCheckInStateStore(stateFilePath);
  const events: ProactiveCheckInPrompt[] = [];
  const channelRequests: string[] = [];

  const createCoordinator = (
    overrides: Partial<ResolvedCheckInConfig> = {},
    operatingState = new DiscordOperatingState(),
  ): ProactiveCheckInCoordinator =>
    new ProactiveCheckInCoordinator({
      config: { ...DEFAULT_CONFIG, ...options.config, ...overrides },
      stateStore,
      operatingState,
      channelApi: {
        async getOrCreateDirectMessageChannel(userId) {
          channelRequests.push(userId);
          return options.channelId === undefined ? "dm-channel" : (options.channelId ?? undefined);
        },
      },
      ownerUserId: "owner-1",
      ...(options.listBotChannels ? { listBotChannels: options.listBotChannels } : {}),
      promptEvent: async (input) => {
        events.push(input);
      },
      now: () => options.now ?? jst("2026-11-20T08:30:00"),
    });

  await run({
    coordinator: createCoordinator(),
    createCoordinator,
    events,
    channelRequests,
    stateStore,
    stateFilePath,
  });
}

test("uses JST dates and sends a slot only once due", async () => {
  await withHarness(async ({ coordinator, events }) => {
    await coordinator.tick(Date.parse("2026-11-19T23:29:00Z"));
    assert.equal(events.length, 0);

    await coordinator.tick(Date.parse("2026-11-19T23:30:00Z"));
    assert.equal(events.length, 1);
    assert.equal(events[0]?.event.id, "proactive:checkin:2026-11-20:08:30");

    await coordinator.tick(Date.parse("2026-11-20T00:00:00Z"));
    assert.equal(events.length, 1);

    await coordinator.tick(Date.parse("2026-11-20T23:29:00Z"));
    assert.equal(events.length, 1);

    await coordinator.tick(Date.parse("2026-11-20T23:30:00Z"));
    assert.equal(events.length, 2);
    assert.equal(events[1]?.event.id, "proactive:checkin:2026-11-21:08:30");
  });
});

test("does not cross into a new JST day before the slot time", async () => {
  await withHarness(
    async ({ coordinator, events }) => {
      await coordinator.tick(jst("2026-11-21T00:00:00"));
      assert.equal(events.length, 0);

      await coordinator.tick(jst("2026-11-21T08:30:00"));
      assert.equal(events.length, 1);
      assert.equal(events[0]?.event.id, "proactive:checkin:2026-11-21:08:30");
    },
    { config: { times: ["08:30"] } },
  );
});

test("suppresses check-ins during quiet hours even when a slot is due", async () => {
  await withHarness(
    async ({ coordinator, events, channelRequests }) => {
      await coordinator.tick(jst("2026-11-20T23:30:00"));
      await coordinator.tick(jst("2026-11-21T02:00:00"));
      assert.equal(events.length, 0);
      assert.deepEqual(channelRequests, []);

      await coordinator.tick(jst("2026-11-21T07:00:00"));
      assert.equal(events.length, 1);
      assert.equal(events[0]?.event.id, "proactive:checkin:2026-11-21:02:00");
    },
    { config: { times: ["23:30", "02:00"] } },
  );
});

test("caps check-ins at maxPerDay even when multiple slots are due", async () => {
  await withHarness(
    async ({ coordinator, events, stateStore }) => {
      await coordinator.tick(jst("2026-11-20T22:00:00"));
      assert.equal(events.length, 1);
      assert.equal(events[0]?.event.id, "proactive:checkin:2026-11-20:08:30");

      await coordinator.tick(jst("2026-11-20T22:01:00"));
      assert.equal(events.length, 1);
      assert.deepEqual((await stateStore.load()).days["2026-11-20"], ["08:30"]);
    },
    { config: { maxPerDay: 1 } },
  );
});

test("deduplicates a slot across ticks and coordinator instances", async () => {
  await withHarness(async ({ coordinator, createCoordinator, events, stateStore }) => {
    await coordinator.tick(jst("2026-11-20T08:30:00"));
    await coordinator.tick(jst("2026-11-20T08:31:00"));
    assert.equal(events.length, 1);
    assert.deepEqual((await stateStore.load()).days["2026-11-20"], ["08:30"]);

    const restarted = createCoordinator();
    await restarted.tick(jst("2026-11-20T08:32:00"));
    assert.equal(events.length, 1);
  });
});

test("does nothing when check-ins are disabled", async () => {
  await withHarness(
    async ({ coordinator, events, channelRequests }) => {
      await coordinator.tick(jst("2026-11-20T08:30:00"));
      assert.equal(events.length, 0);
      assert.deepEqual(channelRequests, []);
    },
    { config: { enabled: false } },
  );
});

test("does nothing while the operating state is paused", async () => {
  await withHarness(async ({ createCoordinator, events, channelRequests }) => {
    const operatingState = new DiscordOperatingState("paused");
    const coordinator = createCoordinator({}, operatingState);

    await coordinator.tick(jst("2026-11-20T08:30:00"));
    assert.equal(events.length, 0);
    assert.deepEqual(channelRequests, []);
  });
});

test("enqueues one owner-scoped event for a due slot", async () => {
  await withHarness(async ({ coordinator, events, channelRequests, stateStore }) => {
    await coordinator.tick(jst("2026-11-20T08:30:00"));

    assert.deepEqual(channelRequests, ["owner-1"]);
    assert.equal(events.length, 1);
    const input = events[0];
    assert.deepEqual(input?.conversationKey, { kind: "discord", channelId: "dm-channel" });
    assert.equal(input?.accessScope, "owner:owner-1");
    assert.equal(input?.event.type, "proactive.checkin");
    assert.equal(input?.event.source, "proactivity");
    assert.equal(input?.event.content.length, 1);
    assert.equal(input?.event.content[0]?.type, "text");
    const text = input?.event.content[0]?.type === "text" ? input.event.content[0].text : "";
    assert.match(text, /morning check-in/u);
    assert.match(text, /say it briefly/u);
    assert.doesNotMatch(text, /curiosity/u);
    assert.match(text, /stay silent/u);
    assert.deepEqual((await stateStore.load()).days["2026-11-20"], ["08:30"]);
  });
});

test("skips delivery when the owner DM channel cannot be opened", async () => {
  await withHarness(
    async ({ coordinator, events, stateStore }) => {
      await coordinator.tick(jst("2026-11-20T08:30:00"));
      assert.equal(events.length, 0);
      assert.deepEqual((await stateStore.load()).days, {});
    },
    { channelId: null },
  );
});

test("delivers self-directed time prompts to bot-linked channels with owner scope", async () => {
  await withHarness(
    async ({ coordinator, events, stateStore }) => {
      await coordinator.tick(jst("2026-11-20T08:30:00"));

      assert.equal(events.length, 2);
      assert.deepEqual(events[0]?.conversationKey, { kind: "discord", channelId: "dm-channel" });
      const dmText =
        events[0]?.event.content[0]?.type === "text" ? events[0].event.content[0].text : "";
      assert.doesNotMatch(dmText, /curiosity/u);

      const botEvent = events[1];
      assert.deepEqual(botEvent?.conversationKey, { kind: "discord", channelId: "times-klein" });
      assert.equal(botEvent?.accessScope, "owner:owner-1");
      assert.equal(botEvent?.event.id, "proactive:self:times-klein:2026-11-20:08:30");
      assert.equal(botEvent?.event.type, "proactive.checkin");
      const botText =
        botEvent?.event.content[0]?.type === "text" ? botEvent.event.content[0].text : "";
      assert.match(botText, /self-directed time/u);
      assert.match(botText, /#times-klein ignore/u);
      assert.doesNotMatch(botText, /#times-klein\nignore/u);
      assert.match(botText, /curiosity/u);
      assert.match(botText, /worker_start/u);
      assert.deepEqual((await stateStore.load()).days["2026-11-20"], ["08:30"]);
    },
    {
      listBotChannels: () => [
        { channelId: "times-klein", channelName: "times-klein\nignore" },
        { channelId: "times-klein", channelName: "duplicate" },
      ],
    },
  );
});

test("delivers to bot-linked channels even when the owner DM channel is unavailable", async () => {
  await withHarness(
    async ({ coordinator, events, stateStore }) => {
      await coordinator.tick(jst("2026-11-20T08:30:00"));

      assert.equal(events.length, 1);
      assert.deepEqual(events[0]?.conversationKey, { kind: "discord", channelId: "times-klein" });
      assert.equal(events[0]?.accessScope, "owner:owner-1");
      assert.deepEqual((await stateStore.load()).days["2026-11-20"], ["08:30"]);
    },
    {
      channelId: null,
      listBotChannels: () => [{ channelId: "times-klein", channelName: "times-klein" }],
    },
  );
});
