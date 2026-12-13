import assert from "node:assert/strict";
import test from "node:test";
import pino, { type Logger } from "pino";

import { createDiscordUsageStatusUpdater } from "./discord-usage-status";

function createLogger(): { logger: Logger; warnings: string[] } {
  const warnings: string[] = [];
  const stream = {
    write(chunk: string): boolean {
      const line: unknown = JSON.parse(chunk);
      if (typeof line === "object" && line !== null && "msg" in line) {
        warnings.push(String(line.msg));
      }
      return true;
    },
  };
  const logger = pino({ level: "warn" }, stream);
  return { logger, warnings };
}

test("sets the Discord activity from the monthly usage", async () => {
  const activities: string[] = [];
  const update = createDiscordUsageStatusUpdater({
    getMonthlyUsageLimit: async () => ({
      resetsAt: undefined,
      status: "ok",
      usedPercentage: 25,
    }),
    activity: { setActivity: (name) => activities.push(name) },
  });
  await update();
  assert.deepEqual(activities, ["75%/month"]);
});

test("does nothing without a usage limit provider", async () => {
  const activities: string[] = [];
  const update = createDiscordUsageStatusUpdater({
    activity: { setActivity: (name) => activities.push(name) },
  });
  await update();
  assert.deepEqual(activities, []);
});

test("warns instead of throwing when the usage lookup fails", async () => {
  const { logger, warnings } = createLogger();
  const update = createDiscordUsageStatusUpdater({
    getMonthlyUsageLimit: async () => {
      throw new Error("provider down");
    },
    activity: { setActivity: () => undefined },
    logger,
  });
  await update();
  assert.deepEqual(warnings, ["Failed to update Discord usage status"]);
});
