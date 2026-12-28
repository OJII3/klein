import assert from "node:assert/strict";

import { test } from "bun:test";

import { PROACTIVE_DELIVERY_MODE_BEHAVIOR, describeDeliveryMode } from "./proactive-delivery-mode";
import { MODE_BY_URGENCY } from "./proactive-delivery-policy";
import type { ProactiveDeliveryMode } from "@shared/model/proactivity/proactive-preferences";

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

test("keeps the urgency mapping and delivery mode behavior consistent", () => {
  for (const [urgency, mode] of Object.entries(MODE_BY_URGENCY)) {
    assert.equal(describeDeliveryMode(mode).urgency, urgency, urgency);
  }

  for (const mode of MODES) {
    const { urgency } = describeDeliveryMode(mode);
    if (urgency === "today") continue;
    assert.equal(MODE_BY_URGENCY[urgency], mode, mode);
  }
});
