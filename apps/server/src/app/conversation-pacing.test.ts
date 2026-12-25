import assert from "node:assert/strict";
import test from "node:test";

import {
  ConversationPacingTracker,
  MAX_CONSECUTIVE_BOT_REPLIES,
  SPONTANEOUS_PACING_WINDOW_MS,
  formatSpontaneousReplyPacingGuidance,
} from "./conversation-pacing";

test("provides pacing awareness across consecutive unaddressed human replies without suppressing them", () => {
  const tracker = new ConversationPacingTracker();
  const now = 1_000_000;

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }, now), {
    action: "reply-allowed",
    addressed: false,
  });
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true }, now);

  for (let count = 1; count <= 5; count += 1) {
    assert.deepEqual(
      tracker.evaluateIncoming("channel-1", { addressedToSelf: false }, now + count),
      {
        action: "allow-with-caution",
        consecutiveCount: count,
      },
    );
    tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true }, now + count);
  }
});

test("resets spontaneous reply caution after staying silent once", () => {
  const tracker = new ConversationPacingTracker();
  const now = 1_000_000;

  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true }, now);
  assert.equal(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false }, now + 1_000).action,
    "allow-with-caution",
  );
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: false }, now + 1_000);

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }, now + 2_000), {
    action: "reply-allowed",
    addressed: false,
  });
});

test("expires pacing state naturally after the channel is quiet for the pacing window", () => {
  const tracker = new ConversationPacingTracker();
  const now = 1_000_000;

  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true }, now);
  assert.equal(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false }, now + 10_000).action,
    "allow-with-caution",
  );

  assert.deepEqual(
    tracker.evaluateIncoming(
      "channel-1",
      { addressedToSelf: false },
      now + SPONTANEOUS_PACING_WINDOW_MS,
    ),
    { action: "reply-allowed", addressed: false },
  );
});

test("caps consecutive replies to other bots without suppressing subsequent human messages", () => {
  const tracker = new ConversationPacingTracker();
  const now = 1_000_000;

  for (let i = 0; i < MAX_CONSECUTIVE_BOT_REPLIES; i += 1) {
    assert.notEqual(
      tracker.evaluateIncoming("channel-1", { addressedToSelf: false, fromBot: true }, now + i)
        .action,
      "suppress",
    );
    tracker.recordOutcome(
      "channel-1",
      {
        addressedToSelf: false,
        sentReply: true,
        fromBot: true,
      },
      now + i,
    );
  }

  assert.deepEqual(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false, fromBot: true }, now + 10),
    { action: "suppress", reason: "bot-loop" },
  );

  assert.deepEqual(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false, fromBot: false }, now + 11),
    { action: "allow-with-caution", consecutiveCount: MAX_CONSECUTIVE_BOT_REPLIES },
  );
  tracker.recordOutcome(
    "channel-1",
    { addressedToSelf: false, sentReply: true, fromBot: false },
    now + 11,
  );
  assert.notEqual(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false, fromBot: true }, now + 12)
      .action,
    "suppress",
  );
});

test("clears pacing state immediately when a human addresses the character", () => {
  const tracker = new ConversationPacingTracker();
  const now = 1_000_000;

  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true }, now);
  tracker.recordOutcome("channel-1", { addressedToSelf: false, sentReply: true }, now + 1);
  assert.equal(
    tracker.evaluateIncoming("channel-1", { addressedToSelf: false }, now + 2).action,
    "allow-with-caution",
  );

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: true }, now + 3), {
    action: "reply-allowed",
    addressed: true,
  });
  tracker.recordOutcome("channel-1", { addressedToSelf: true, sentReply: true }, now + 3);

  assert.deepEqual(tracker.evaluateIncoming("channel-1", { addressedToSelf: false }, now + 4), {
    action: "reply-allowed",
    addressed: false,
  });
});

test("formats natural pacing guidance with the consecutive unaddressed reply count", () => {
  const firstGuidance = formatSpontaneousReplyPacingGuidance(1);
  assert.match(firstGuidance, /previous unaddressed message/);
  assert.match(firstGuidance, /Call `discord_silent` unless/);
  assert.match(firstGuidance, /bare link posts/);

  const laterGuidance = formatSpontaneousReplyPacingGuidance(3);
  assert.match(laterGuidance, /3 consecutive times/);
  assert.match(laterGuidance, /Default to calling `discord_silent`/);
  assert.match(laterGuidance, /bare URLs/);
});
