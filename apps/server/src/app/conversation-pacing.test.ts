import assert from "node:assert/strict";
import test from "node:test";

import {
  ConversationPacingTracker,
  MAX_CONSECUTIVE_SPONTANEOUS_REPLIES,
  SILENT_RESET_THRESHOLD,
  SPONTANEOUS_COOLDOWN_MESSAGES,
} from "./conversation-pacing";

test("warns after one spontaneous reply and suppresses after reaching the consecutive cap", () => {
  const tracker = new ConversationPacingTracker();

  assert.deepEqual(tracker.evaluateIncoming("channel-1", false), {
    action: "reply-allowed",
    addressed: false,
  });
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });

  assert.deepEqual(tracker.evaluateIncoming("channel-1", false), {
    action: "allow-with-caution",
    consecutiveCount: 1,
  });
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });

  for (let i = 0; i < SPONTANEOUS_COOLDOWN_MESSAGES; i += 1) {
    assert.deepEqual(tracker.evaluateIncoming("channel-1", false), {
      action: "suppress",
      reason: "cooldown",
    });
  }

  assert.deepEqual(tracker.evaluateIncoming("channel-1", false), {
    action: "reply-allowed",
    addressed: false,
  });
  assert.equal(MAX_CONSECUTIVE_SPONTANEOUS_REPLIES, 2);
});

test("resets spontaneous reply caution after staying silent for enough unaddressed messages", () => {
  const tracker = new ConversationPacingTracker();

  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });
  for (let i = 0; i < SILENT_RESET_THRESHOLD - 1; i += 1) {
    assert.equal(tracker.evaluateIncoming("channel-1", false).action, "allow-with-caution");
    tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: false });
  }

  assert.equal(tracker.evaluateIncoming("channel-1", false).action, "allow-with-caution");
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: false });

  assert.deepEqual(tracker.evaluateIncoming("channel-1", false), {
    action: "reply-allowed",
    addressed: false,
  });
});

test("clears cooldown immediately when a human addresses the character", () => {
  const tracker = new ConversationPacingTracker();

  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });
  assert.equal(tracker.evaluateIncoming("channel-1", false).action, "suppress");

  assert.deepEqual(tracker.evaluateIncoming("channel-1", true), {
    action: "reply-allowed",
    addressed: true,
  });
  tracker.recordOutcome("channel-1", { addressedToSelf: true, sentReply: true });

  assert.deepEqual(tracker.evaluateIncoming("channel-1", false), {
    action: "reply-allowed",
    addressed: false,
  });
});
