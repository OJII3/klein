import assert from "node:assert/strict";
import { resolve } from "node:path";

import { test } from "bun:test";

import type { ProactivityFeatureConfig } from "../application/proactive-config";
import { resolveProactivityConfig } from "./proactive-config";

function createConfig(
  proactivity?: ProactivityFeatureConfig,
): ProactivityFeatureConfig | undefined {
  return proactivity;
}

test("returns disabled defaults when proactivity is not configured", () => {
  const config = resolveProactivityConfig(createConfig(), "/tmp/klein-agent");

  assert.deepEqual(config, {
    enabled: false,
    preferencesDirectory: resolve("/tmp/klein-agent", "proactive/preferences"),
    followUpDirectory: resolve("/tmp/klein-agent", "proactive/follow-ups"),
    signalDirectory: resolve("/tmp/klein-agent", "proactive/signals"),
    defaults: {
      defaultMode: "interrupt",
      maxPerDay: 8,
      publicChannels: false,
    },
    promiseGuard: "log",
    checkIns: {
      enabled: false,
      times: ["08:30", "21:30"],
      quietHours: { start: "23:00", end: "07:00" },
      maxPerDay: 2,
    },
  });
});

test("keeps explicit paths and policy values", () => {
  const config = resolveProactivityConfig(
    createConfig({
      enabled: true,
      preferencesDirectory: "custom/preferences",
      followUpDirectory: "/srv/klein/follow-ups",
      signalDirectory: "signals",
      defaultMode: "digest",
      quietHours: { start: "22:30", end: "07:30" },
      digestAt: "08:15",
      maxPerDay: 5,
      publicChannels: true,
      promiseGuard: "block",
    }),
    "/tmp/klein-agent",
  );

  assert.deepEqual(config, {
    enabled: true,
    preferencesDirectory: resolve("custom/preferences"),
    followUpDirectory: resolve("/srv/klein/follow-ups"),
    signalDirectory: resolve("signals"),
    defaults: {
      defaultMode: "digest",
      quietHours: { start: "22:30", end: "07:30" },
      digestAt: "08:15",
      maxPerDay: 5,
      publicChannels: true,
    },
    promiseGuard: "block",
    checkIns: {
      enabled: false,
      times: ["08:30", "21:30"],
      quietHours: { start: "23:00", end: "07:00" },
      maxPerDay: 2,
    },
  });
});

test("allows zero as the daily limit", () => {
  const config = resolveProactivityConfig(
    createConfig({ enabled: true, maxPerDay: 0 }),
    "/tmp/klein-agent",
  );

  assert.equal(config.defaults.maxPerDay, 0);
});

test("uses the configured check-in times, quiet hours, and daily limit", () => {
  const config = resolveProactivityConfig(
    createConfig({
      enabled: true,
      checkIns: {
        enabled: true,
        times: ["07:15", "19:45"],
        quietHours: { start: "22:00", end: "06:30" },
        maxPerDay: 1,
      },
    }),
    "/tmp/klein-agent",
  );

  assert.deepEqual(config.checkIns, {
    enabled: true,
    times: ["07:15", "19:45"],
    quietHours: { start: "22:00", end: "06:30" },
    maxPerDay: 1,
  });
});

test("keeps check-ins disabled when proactivity is disabled", () => {
  const config = resolveProactivityConfig(
    createConfig({ enabled: false, checkIns: { enabled: true } }),
    "/tmp/klein-agent",
  );

  assert.equal(config.checkIns.enabled, false);
});
