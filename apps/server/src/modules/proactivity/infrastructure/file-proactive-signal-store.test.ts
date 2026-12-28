import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "bun:test";

import {
  markSignalDismissed,
  markSignalExpired,
  markSignalSurfaced,
} from "../domain/proactive-signal";
import type { ProactiveSignal } from "@shared/model/proactivity/proactive-signal";
import { FileProactiveSignalStore } from "./file-proactive-signal-store";

async function withTempDir(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "klein-proactive-signals-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const base: ProactiveSignal = {
  version: 1,
  id: "signal-1",
  channelId: "channel-a",
  accessScope: "owner:123",
  audience: "owner",
  source: { kind: "watch", ref: "watch-1" },
  topic: "weather",
  title: "雨の予報",
  summary: "雨が降りそう",
  urgency: "today",
  dedupeKey: "dedupe-1",
  observedAt: "2026-11-20T00:00:00.000Z",
  status: "queued",
};

function makeSignal(id: string, overrides: Partial<ProactiveSignal> = {}): ProactiveSignal {
  return { ...base, id, dedupeKey: `dedupe-${id}`, ...overrides };
}

test("stores and updates signals", async () => {
  await withTempDir(async (directory) => {
    const store = new FileProactiveSignalStore(directory);
    await store.create(base);

    assert.deepEqual(await store.get(base.id), base);
    assert.deepEqual(await store.get("missing"), undefined);

    const surfaced = await store.mutate(base.id, (current) =>
      markSignalSurfaced(current, "attach", Date.parse("2026-11-20T01:00:00.000Z"), ["message-1"]),
    );
    assert.deepEqual(
      surfaced,
      markSignalSurfaced(base, "attach", Date.parse("2026-11-20T01:00:00.000Z"), ["message-1"]),
    );
    assert.deepEqual(await store.get(base.id), surfaced);
    assert.deepEqual(await store.mutate("missing", () => base), undefined);
  });
});

test("keeps fields written by concurrent mutations", async () => {
  await withTempDir(async (directory) => {
    const firstStore = new FileProactiveSignalStore(directory);
    const secondStore = new FileProactiveSignalStore(directory);
    const surfaced = makeSignal("surfacing");
    const expiring = makeSignal("expiring");
    await firstStore.create(surfaced);
    await firstStore.create(expiring);

    await Promise.all([
      firstStore.mutate(surfaced.id, (current) =>
        markSignalSurfaced(current, "attach", Date.parse("2026-11-20T01:00:00.000Z")),
      ),
      secondStore.mutate(surfaced.id, (current) => ({
        ...current,
        title: "同時更新のタイトル",
      })),
      firstStore.mutate(expiring.id, (current) =>
        markSignalExpired(current, Date.parse("2026-11-20T01:00:00.000Z")),
      ),
      secondStore.mutate(expiring.id, (current) => ({ ...current, requestedMode: "digest" })),
    ]);

    const storedSurfaced = await firstStore.get(surfaced.id);
    assert.equal(storedSurfaced?.status, "surfaced");
    assert.equal(storedSurfaced?.title, "同時更新のタイトル");
    assert.deepEqual(storedSurfaced?.delivery, {
      mode: "attach",
      surfacedAt: "2026-11-20T01:00:00.000Z",
    });

    const storedExpiring = await firstStore.get(expiring.id);
    assert.equal(storedExpiring?.status, "expired");
    assert.equal(storedExpiring?.requestedMode, "digest");
  });
});

test("finds queued, surfaced, and dismissed signals by dedupe key", async () => {
  await withTempDir(async (directory) => {
    const store = new FileProactiveSignalStore(directory);
    const queued = makeSignal("queued", { dedupeKey: "key-queued" });
    const surfaced = markSignalSurfaced(
      makeSignal("surfaced", { dedupeKey: "key-surfaced" }),
      "attach",
      Date.parse("2026-11-20T01:00:00.000Z"),
    );
    const dismissed = markSignalDismissed(
      makeSignal("dismissed", { dedupeKey: "key-dismissed" }),
      Date.now(),
    );
    const expired = makeSignal("expired", { dedupeKey: "key-expired", status: "expired" });

    await Promise.all([queued, surfaced, dismissed, expired].map((signal) => store.create(signal)));

    assert.deepEqual(await store.findActiveByDedupeKey("key-queued"), queued);
    assert.deepEqual(await store.findActiveByDedupeKey("key-surfaced"), surfaced);
    assert.deepEqual(await store.findActiveByDedupeKey("key-dismissed"), dismissed);
    assert.deepEqual(await store.findActiveByDedupeKey("key-expired"), undefined);
    assert.deepEqual(await store.findActiveByDedupeKey("unknown"), undefined);
  });
});

test("returns the newest non-expired signal for a dedupe key", async () => {
  await withTempDir(async (directory) => {
    const store = new FileProactiveSignalStore(directory);
    const older = makeSignal("older", {
      dedupeKey: "shared",
      observedAt: "2026-11-20T00:00:00.000Z",
    });
    const newer = makeSignal("newer", {
      dedupeKey: "shared",
      observedAt: "2026-11-20T02:00:00.000Z",
    });
    const expired = makeSignal("expired", {
      dedupeKey: "shared",
      observedAt: "2026-11-20T03:00:00.000Z",
      status: "expired",
    });

    await Promise.all([newer, expired, older].map((signal) => store.create(signal)));

    assert.deepEqual(await store.findActiveByDedupeKey("shared"), newer);
  });
});

test("lists queued signals by scope and planned delivery mode", async () => {
  await withTempDir(async (directory) => {
    const store = new FileProactiveSignalStore(directory);
    const attach = makeSignal("attach", { delivery: { mode: "attach" } });
    const digest = makeSignal("digest", {
      delivery: { mode: "digest" },
      observedAt: "2026-11-20T00:01:00.000Z",
    });
    const plain = makeSignal("plain", { observedAt: "2026-11-20T00:02:00.000Z" });
    const surfaced = markSignalSurfaced(
      makeSignal("surfaced"),
      "attach",
      Date.parse("2026-11-20T01:00:00.000Z"),
    );
    const otherChannel = makeSignal("other-channel", {
      channelId: "channel-b",
      observedAt: "2026-11-20T00:03:00.000Z",
    });
    const publicScope = makeSignal("public-scope", {
      accessScope: "public",
      observedAt: "2026-11-20T00:04:00.000Z",
    });
    const otherChannelPublic = makeSignal("other-channel-public", {
      channelId: "channel-b",
      accessScope: "public",
      observedAt: "2026-11-20T00:05:00.000Z",
    });

    await Promise.all(
      [attach, digest, plain, surfaced, otherChannel, publicScope, otherChannelPublic].map(
        (signal) => store.create(signal),
      ),
    );

    assert.deepEqual(await store.listQueued("channel-a", "owner:123"), [attach, digest, plain]);
    assert.deepEqual(await store.listQueued("channel-a", "owner:123", "attach"), [attach]);
    assert.deepEqual(await store.listQueued("channel-a", "owner:123", "digest"), [digest]);
    assert.deepEqual(await store.listQueued("channel-a", "owner:123", "silent"), []);
    assert.deepEqual(await store.listQueued("channel-a", "public"), [publicScope]);
    assert.deepEqual(await store.listAll(), [
      attach,
      surfaced,
      digest,
      plain,
      otherChannel,
      publicScope,
      otherChannelPublic,
    ]);
    assert.deepEqual(await store.listAllQueued(), [
      attach,
      digest,
      plain,
      otherChannel,
      publicScope,
      otherChannelPublic,
    ]);
  });
});

test("counts surfacing events since a timestamp while excluding silent deliveries", async () => {
  await withTempDir(async (directory) => {
    const store = new FileProactiveSignalStore(directory);
    const first = markSignalSurfaced(
      makeSignal("first"),
      "attach",
      Date.parse("2026-11-20T01:00:00.000Z"),
    );
    const second = markSignalDismissed(
      markSignalSurfaced(makeSignal("second"), "digest", Date.parse("2026-11-20T02:00:00.000Z")),
      Date.parse("2026-11-20T03:00:00.000Z"),
    );
    const silent = markSignalSurfaced(
      makeSignal("silent"),
      "silent",
      Date.parse("2026-11-20T02:30:00.000Z"),
    );
    const otherChannel = markSignalSurfaced(
      makeSignal("other-channel", { channelId: "channel-b" }),
      "attach",
      Date.parse("2026-11-20T04:00:00.000Z"),
    );
    const queued = makeSignal("queued");

    await Promise.all(
      [first, second, silent, otherChannel, queued].map((signal) => store.create(signal)),
    );

    assert.equal(
      await store.countSurfacedSince("channel-a", "owner:123", "2026-11-20T01:00:00.000Z"),
      2,
    );
    assert.equal(
      await store.countSurfacedSince("channel-a", "owner:123", "2026-11-20T01:30:00.000Z"),
      1,
    );
    assert.equal(
      await store.countSurfacedSince("channel-a", "owner:123", "2026-11-20T02:30:00.000Z"),
      0,
    );
    assert.equal(
      await store.countSurfacedSince("channel-a", "owner:123", "2026-11-20T05:00:00.000Z"),
      0,
    );
    assert.equal(
      await store.countSurfacedSince("channel-b", "owner:123", "2026-11-20T01:00:00.000Z"),
      1,
    );
    await assert.rejects(
      store.countSurfacedSince("channel-a", "owner:123", "yesterday"),
      TypeError,
    );
  });
});

test("encodes IDs in file names", async () => {
  await withTempDir(async (directory) => {
    const store = new FileProactiveSignalStore(directory);
    const encoded = makeSignal("sig/1");

    await store.create(encoded);

    assert.deepEqual(await readdir(directory), ["sig%2F1.json"]);
    assert.deepEqual(await store.get(encoded.id), encoded);
  });
});

test("quarantines corrupt JSON instead of failing every read", async () => {
  await withTempDir(async (directory) => {
    const store = new FileProactiveSignalStore(directory);
    await store.create(base);
    await writeFile(join(directory, "broken.json"), "not json", "utf8");
    await writeFile(join(directory, "notes.txt"), "ignored", "utf8");

    assert.deepEqual(await store.get("broken"), undefined);
    assert.deepEqual(await store.findActiveByDedupeKey("dedupe-1"), base);
    assert.deepEqual(await store.listQueued("channel-a", "owner:123"), [base]);
    assert.deepEqual(await store.listAllQueued(), [base]);
    assert.equal(
      await store.countSurfacedSince("channel-a", "owner:123", "2026-11-20T00:00:00.000Z"),
      0,
    );
    assert.equal((await readdir(join(directory, "corrupt"))).length, 1);
  });
});

test("treats a missing directory as empty", async () => {
  await withTempDir(async (directory) => {
    const store = new FileProactiveSignalStore(join(directory, "missing"));

    assert.deepEqual(await store.get("anything"), undefined);
    assert.deepEqual(await store.findActiveByDedupeKey("dedupe-1"), undefined);
    assert.deepEqual(await store.listQueued("channel-a", "public"), []);
    assert.deepEqual(await store.listAllQueued(), []);
    assert.equal(
      await store.countSurfacedSince("channel-a", "public", "2026-11-20T00:00:00.000Z"),
      0,
    );
  });
});
