import assert from "node:assert/strict";
import test from "node:test";

import {
  ConversationPacingTracker,
  MAX_CONSECUTIVE_BOT_REPLIES,
  MAX_CONSECUTIVE_SPONTANEOUS_REPLIES,
  SPONTANEOUS_COOLDOWN_MESSAGES,
  formatSpontaneousReplyPacingGuidance,
} from "./conversation-pacing";

test("allows multi-turn same-context unaddressed conversation up to the safety ceiling", () => {
  const tracker = new ConversationPacingTracker();

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }), {
    action: "reply-allowed",
    addressed: false,
  });
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });

  for (let count = 1; count < MAX_CONSECUTIVE_SPONTANEOUS_REPLIES; count += 1) {
    assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }), {
      action: "allow-with-caution",
      consecutiveCount: count,
    });
    tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });
  }

  for (let i = 0; i < SPONTANEOUS_COOLDOWN_MESSAGES; i += 1) {
    assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }), {
      action: "suppress",
      reason: "cooldown",
    });
  }

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }), {
    action: "reply-allowed",
    addressed: false,
  });
});

test("resets spontaneous reply caution after staying silent once", () => {
  const tracker = new ConversationPacingTracker();

  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });
  assert.equal(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false }).action,
    "allow-with-caution",
  );
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: false });

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }), {
    action: "reply-allowed",
    addressed: false,
  });
});

test("caps consecutive replies to other bots earlier than human conversations", () => {
  const tracker = new ConversationPacingTracker();

  for (let i = 0; i < MAX_CONSECUTIVE_BOT_REPLIES; i += 1) {
    assert.notEqual(
      tracker.evaluateIncoming("channel-1", { addressedToSelf: false, fromBot: true }).action,
      "suppress",
    );
    tracker.recordOutcome("channel-1", {
      addressedToSelf: false,
      sentReply: true,
      fromBot: true,
    });
  }

  assert.deepEqual(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false, fromBot: true }),
    { action: "suppress", reason: "cooldown" },
  );
});

test("clears cooldown immediately when a human addresses the character", () => {
  const tracker = new ConversationPacingTracker();

  for (let i = 0; i < MAX_CONSECUTIVE_SPONTANEOUS_REPLIES; i += 1) {
    tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true });
  }
  assert.equal(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false }).action,
    "suppress",
  );

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: true }), {
    action: "reply-allowed",
    addressed: true,
  });
  tracker.recordOutcome("channel-1", { addressedToSelf: true, sentReply: true });

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }), {
    action: "reply-allowed",
    addressed: false,
  });
});

test("formats pacing guidance with the consecutive unaddressed reply count", () => {
  assert.match(formatSpontaneousReplyPacingGuidance(1), /previous unaddressed message/);
  assert.match(formatSpontaneousReplyPacingGuidance(3), /3 consecutive times/);
});
