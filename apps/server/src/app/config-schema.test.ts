import assert from "node:assert/strict";

import { test } from "bun:test";
import { Check } from "typebox/value";

import { ConfigSchema } from "./config-schema";

function createConfig(proactivity?: unknown, surfaceRewrite?: unknown): unknown {
  return {
    version: 1,
    llm: {
      provider: "opencode-go",
      model: "main-model",
      ...(surfaceRewrite === undefined ? {} : { surfaceRewrite }),
    },
    runtime: { agentDir: "/tmp/klein-agent" },
    discord: { access: { default: "deny", directMessages: "deny" } },
    features: {
      sharedMemory: { enabled: false },
      ...(proactivity ? { proactivity } : {}),
      minecraft: { enabled: false },
    },
  };
}

test("accepts check-in times and quiet hours in HH:MM", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig({
        enabled: true,
        checkIns: {
          enabled: true,
          times: ["08:30", "21:30"],
          quietHours: { start: "23:00", end: "07:00" },
          maxPerDay: 2,
        },
      }),
    ),
    true,
  );
});

test("rejects check-in times outside a valid 24-hour clock", () => {
  for (const time of ["8:30", "24:00", "08:60"]) {
    assert.equal(
      Check(
        ConfigSchema,
        createConfig({
          enabled: true,
          checkIns: { enabled: true, times: [time] },
        }),
      ),
      false,
    );
  }
});

test("accepts a surface rewrite model block", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig(undefined, {
        provider: "opencode-go",
        model: "qwen3.8-flash",
        thinkingLevel: "off",
        timeoutMs: 2500,
      }),
    ),
    true,
  );
});

test("rejects invalid surface rewrite configuration", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig(undefined, {
        provider: "opencode-go",
        model: "qwen3.8-flash",
        timeoutMs: 0,
      }),
    ),
    false,
  );
  assert.equal(
    Check(
      ConfigSchema,
      createConfig(undefined, {
        provider: "opencode-go",
        model: "qwen3.8-flash",
        unknown: true,
      }),
    ),
    false,
  );
});

test("rejects malformed check-in quiet hours", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig({
        enabled: true,
        checkIns: {
          enabled: true,
          quietHours: { start: "23:00", end: "25:00" },
        },
      }),
    ),
    false,
  );
  assert.equal(
    Check(
      ConfigSchema,
      createConfig({
        enabled: true,
        checkIns: {
          enabled: true,
          quietHours: { start: "23:00" },
        },
      }),
    ),
    false,
  );
});
