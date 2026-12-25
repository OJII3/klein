import assert from "node:assert/strict";

import { test } from "bun:test";

import { PROACTIVE_DELIVERY_MODE_BEHAVIOR, describeDeliveryMode } from "./proactive-delivery-mode";
import type { ProactiveDeliveryMode } from "./proactive-preference";

const MODES: readonly ProactiveDeliveryMode[] = ["interrupt", "attach", "digest", "silent"];

test("gives every delivery mode exactly one delivery action", () => {
  for (const mode of MODES) {
    const behavior = describeDeliveryMode(mode);
    const actions = [behavior.interrupts, behavior.attaches, behavior.digests, behavior.silent];
    assert.equal(actions.filter(Boolean).length, 1, mode);
  }
});

test("preserves the behavior of every delivery mode", () => {
  assert.deepEqual(PROACTIVE_DELIVERY_MODE_BEHAVIOR, {
    interrupt: {
      urgency: "now",
      interrupts: true,
      attaches: false,
      digests: false,
      silent: false,
      requiresDigestAt: false,
    },
    attach: {
      urgency: "today",
      interrupts: false,
      attaches: true,
      digests: false,
      silent: false,
      requiresDigestAt: false,
    },
    digest: {
      urgency: "digest",
      interrupts: false,
      attaches: false,
      digests: true,
      silent: false,
      requiresDigestAt: true,
    },
    silent: {
      urgency: "silent",
      interrupts: false,
      attaches: false,
      digests: false,
      silent: true,
      requiresDigestAt: false,
    },
  });
});
