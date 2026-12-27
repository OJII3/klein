import assert from "node:assert/strict";
import test from "node:test";

import { createDiscordOperatingLifecycle } from "./discord-operating-lifecycle";

test("exposes a read-only status view that follows lifecycle mode changes", () => {
  const lifecycle = createDiscordOperatingLifecycle();

  assert.equal(lifecycle.status.mode, "active");
  assert.equal(lifecycle.status.isActive(), true);
  assert.equal("setMode" in lifecycle.status, false);

  lifecycle.control.setMode("paused");
  assert.equal(lifecycle.status.mode, "paused");
  assert.equal(lifecycle.status.isActive(), false);
});

test("creates an independent operating state per lifecycle", () => {
  const first = createDiscordOperatingLifecycle();
  const second = createDiscordOperatingLifecycle("paused");

  first.control.setMode("paused");
  assert.equal(first.status.isActive(), false);
  assert.equal(second.status.isActive(), false);

  second.control.setMode("active");
  assert.equal(first.status.isActive(), false);
  assert.equal(second.status.isActive(), true);
});
