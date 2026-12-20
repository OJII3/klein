import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createTempDir } from "../../testing/temp-dir";
import { createPiSettingsManager } from "./pi-session-bootstrap";

test("does not trust project Pi settings for session bootstrap", async () => {
  await using temp = await createTempDir("klein-pi-settings-");
  const agentDir = join(temp.path, "agent");
  const cwd = join(temp.path, "workspace");
  await mkdir(agentDir, { recursive: true });
  await mkdir(join(cwd, ".pi"), { recursive: true });
  await writeFile(
    join(cwd, ".pi", "settings.json"),
    JSON.stringify({ httpIdleTimeoutMs: "invalid", steeringMode: "one-at-a-time" }),
    "utf8",
  );

  const settingsManager = createPiSettingsManager(cwd, agentDir);

  assert.equal(settingsManager.isProjectTrusted(), false);
  assert.notEqual(settingsManager.getHttpIdleTimeoutMs(), "invalid");
  assert.notEqual(settingsManager.getSettings().steeringMode, "one-at-a-time");
});
