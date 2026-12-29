import assert from "node:assert/strict";

import { test } from "bun:test";

import {
  ProactiveSignalError,
  createSignalDedupeKey,
  formatSignal,
  isSignalExpired,
  markSignalDismissed,
  markSignalExpired,
  markSignalSurfaced,
  parseProactiveSignal,
} from "./proactive-signal";
import type { ProactiveSignal } from "@shared/model/proactivity/proactive-signal";

const observedAt = "2026-11-20T00:00:00.000Z";

const signal: ProactiveSignal = {
  version: 1,
  id: "signal-1",
  channelId: "channel-a",
  accessScope: "owner:123",
  audience: "owner",
  source: { kind: "watch", ref: "watch-1" },
  topic: "weather",
  title: "雨の予報",
  summary: "雨が降りそう",
  evidence: { url: "https://example.com/weather", text: "降水確率 80%" },
  urgency: "today",
  dedupeKey: "dedupe-1",
  observedAt,
  status: "queued",
};

test("parses a stored signal with optional evidence and delivery", () => {
  const stored = {
    ...signal,
    expiresAt: "2026-11-21T00:00:00.000Z",
    requestedMode: "attach",
    delivery: {
      mode: "attach",
      surfacedAt: "2026-11-20T01:00:00.000Z",
      messageIds: ["message-1", "message-2"],
    },
  };
  assert.deepEqual(parseProactiveSignal(JSON.parse(JSON.stringify(stored))), stored);
  assert.deepEqual(parseProactiveSignal(signal), signal);
});

test("accepts a linked user scope", () => {
  assert.equal(
    parseProactiveSignal({ ...signal, accessScope: "user:456" }).accessScope,
    "user:456",
  );
});

test("reports proactive signal error names and codes", () => {
  const error = new ProactiveSignalError("invalid_stored_signal", "id");
  assert.equal(error.name, "ProactiveSignalError");
  assert.equal(error.code, "invalid_stored_signal");
  assert.equal(error.detail, "id");
  assert.equal(error.message, "invalid_stored_signal");
});

test("falls back to the normalized topic when a stored signal has no title", () => {
  const { title: _title, ...legacy } = signal;

  assert.equal(parseProactiveSignal(legacy).title, "weather");
  assert.equal(parseProactiveSignal({ ...legacy, topic: "  weather  " }).title, "weather");
  assert.equal(parseProactiveSignal({ ...signal, title: " 雨の\n予報 " }).title, "雨の 予報");
});

test("rejects malformed signal records", () => {
  assert.throws(() => parseProactiveSignal(null), /invalid_stored_signal_format/u);
  assert.throws(
    () => parseProactiveSignal({ ...signal, version: 2 }),
    /invalid_stored_signal_format/u,
  );
  assert.throws(() => parseProactiveSignal({ ...signal, id: "" }), /invalid_stored_signal/u);
  assert.throws(() => parseProactiveSignal({ ...signal, channelId: "" }), /invalid_stored_signal/u);
  assert.throws(
    () => parseProactiveSignal({ ...signal, accessScope: "public:1" }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, accessScope: "owner:abc" }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, accessScope: "owner:123x" }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, accessScope: "owner:user:123" }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, audience: "everyone" }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, source: { kind: "cron" } }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, source: { kind: "watch", ref: "" } }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, source: { kind: "watch", ref: 1 } }),
    /invalid_stored_signal/u,
  );
  assert.throws(() => parseProactiveSignal({ ...signal, topic: "" }), /invalid_stored_signal/u);
  assert.throws(() => parseProactiveSignal({ ...signal, summary: "" }), /invalid_stored_signal/u);
  assert.throws(() => parseProactiveSignal({ ...signal, title: "" }), /invalid_stored_signal/u);
  assert.throws(() => parseProactiveSignal({ ...signal, title: 1 }), /invalid_stored_signal/u);
  assert.throws(
    () => parseProactiveSignal({ ...signal, urgency: "soon" }),
    /invalid_stored_signal/u,
  );
  assert.throws(() => parseProactiveSignal({ ...signal, dedupeKey: "" }), /invalid_stored_signal/u);
  assert.throws(
    () => parseProactiveSignal({ ...signal, observedAt: "now" }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, status: "waiting" }),
    /invalid_stored_signal/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, evidence: { url: "" } }),
    /invalid_evidence_url/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, evidence: { text: 1 } }),
    /invalid_evidence_text/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, requestedMode: "shout" }),
    /invalid_requested_mode/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, delivery: { mode: "shout" } }),
    /invalid_delivery/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, delivery: { mode: "attach", surfacedAt: "now" } }),
    /invalid_delivery_time/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, delivery: { mode: "attach", messageIds: [] } }),
    /invalid_delivery_message_ids/u,
  );
  assert.throws(
    () => parseProactiveSignal({ ...signal, delivery: { mode: "attach", messageIds: [""] } }),
    /invalid_delivery_message_ids/u,
  );
  assert.throws(
    () =>
      parseProactiveSignal({
        ...signal,
        delivery: { mode: "attach", messageIds: ["message-1", ""] },
      }),
    /invalid_delivery_message_ids/u,
  );
  assert.throws(
    () =>
      parseProactiveSignal({
        ...signal,
        delivery: { mode: "attach", messageIds: [{ length: 1 }] },
      }),
    /invalid_delivery_message_ids/u,
  );
});

test("accepts sources without a ref and preserves its absence", () => {
  const withoutRef = { ...signal, source: { kind: "memory" } };
  assert.deepEqual(parseProactiveSignal(withoutRef), withoutRef);
});

test("drops empty evidence objects", () => {
  const { evidence: _evidence, ...withoutEvidence } = signal;
  assert.deepEqual(parseProactiveSignal({ ...withoutEvidence, evidence: {} }), withoutEvidence);
});

test("builds a stable dedupe key from source, topic, and evidence", () => {
  const base = {
    sourceKind: "watch" as const,
    sourceRef: "watch-1",
    topic: "CI failure",
    evidence: { url: "https://example.com/ci", text: "Build 42 failed" },
  };
  const key = createSignalDedupeKey(base);

  assert.equal(createSignalDedupeKey({ ...base }), key);
  assert.equal(
    key,
    JSON.stringify(["watch", "watch-1", "ci failure", "https://example.com/ci", "build 42 failed"]),
  );
  assert.equal(
    createSignalDedupeKey({
      ...base,
      topic: "  ci   FAILURE ",
      evidence: { ...base.evidence, text: "  build 42   failed " },
    }),
    key,
  );
  assert.notEqual(createSignalDedupeKey({ ...base, sourceRef: "watch-2" }), key);
  assert.notEqual(createSignalDedupeKey({ ...base, topic: "release" }), key);
  assert.notEqual(
    createSignalDedupeKey({
      ...base,
      evidence: { ...base.evidence, url: "https://example.com/other" },
    }),
    key,
  );
  assert.notEqual(createSignalDedupeKey({ ...base, evidence: { text: "Build 42 failed" } }), key);
  const workerKey = createSignalDedupeKey({ sourceKind: "worker", topic: "done" });
  assert.equal(workerKey, JSON.stringify(["worker", "", "done", "", ""]));
  assert.equal(
    workerKey,
    createSignalDedupeKey({ sourceKind: "worker", sourceRef: "", topic: "done" }),
  );
});

test("marks a signal surfaced with its delivery details", () => {
  const now = Date.parse("2026-11-20T03:04:05.000Z");
  const surfaced = markSignalSurfaced(signal, "attach", now, ["message-1", "message-2"]);

  assert.equal(surfaced.status, "surfaced");
  assert.deepEqual(surfaced.delivery, {
    mode: "attach",
    surfacedAt: "2026-11-20T03:04:05.000Z",
    messageIds: ["message-1", "message-2"],
  });
  assert.equal(signal.status, "queued");
  assert.equal(signal.delivery, undefined);

  const withoutNewIds = markSignalSurfaced(surfaced, "digest", now);
  assert.deepEqual(withoutNewIds.delivery?.messageIds, ["message-1", "message-2"]);
  assert.equal(withoutNewIds.delivery?.mode, "digest");
});

test("dismisses and expires a signal without inventing a surfaced time", () => {
  const now = Date.parse("2026-11-20T03:04:05.000Z");
  const dismissed = markSignalDismissed(signal, Date.now());
  const expired = markSignalExpired(signal, Date.now());

  assert.equal(dismissed.status, "dismissed");
  assert.equal(dismissed.delivery, undefined);
  assert.equal(expired.status, "expired");
  assert.equal(expired.delivery, undefined);

  const surfaced = markSignalSurfaced(signal, "attach", Date.parse(observedAt));
  const laterDismissed = markSignalDismissed(surfaced, Date.now());
  assert.deepEqual(laterDismissed.delivery, surfaced.delivery);

  const withoutMessages = markSignalSurfaced(signal, "attach", now, []);
  assert.deepEqual(withoutMessages.delivery, {
    mode: "attach",
    surfacedAt: "2026-11-20T03:04:05.000Z",
  });
});

test("expires a signal at or after its expiry", () => {
  const expiring = { ...signal, expiresAt: "2026-11-21T00:00:00.000Z" };

  assert.equal(isSignalExpired(signal, Date.now()), false);
  assert.equal(isSignalExpired(expiring, Date.parse("2026-11-20T23:59:59.999Z")), false);
  assert.equal(isSignalExpired(expiring, Date.parse("2026-11-21T00:00:00.000Z")), true);
  assert.equal(isSignalExpired(expiring, Date.parse("2026-11-21T00:00:00.001Z")), true);
});

test("formats a signal as one line with title, topic, urgency, and evidence URL", () => {
  assert.equal(
    formatSignal({ ...signal, summary: "  雨が\n降りそう " }),
    "[雨の予報] 雨が 降りそう (weather / today) https://example.com/weather",
  );
  assert.equal(
    formatSignal({ ...signal, title: "  雨の\n予報 ", urgency: "now", evidence: undefined }),
    "[雨の 予報] 雨が降りそう (weather / now)",
  );
  assert.equal(
    formatSignal({ ...signal, urgency: "digest" }),
    "[雨の予報] 雨が降りそう (weather / digest) https://example.com/weather",
  );
  assert.equal(
    formatSignal({ ...signal, urgency: "silent" }),
    "[雨の予報] 雨が降りそう (weather / silent) https://example.com/weather",
  );
  const longSummary = "あ".repeat(300);
  assert.equal(
    formatSignal({ ...signal, summary: longSummary, evidence: undefined }),
    `[雨の予報] ${"あ".repeat(240)}… (weather / today)`,
  );
  assert.equal(
    formatSignal({ ...signal, summary: "あ".repeat(240), evidence: undefined }),
    `[雨の予報] ${"あ".repeat(240)} (weather / today)`,
  );
});
