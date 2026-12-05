import assert from "node:assert/strict";
import test from "node:test";

import { resolveDevToolsPort } from "./endpoint";

test("explains how to provide a browser profile when none is available", async () => {
  const previousProfile = process.env.AGENT_BROWSER_PROFILE;
  delete process.env.AGENT_BROWSER_PROFILE;
  try {
    await assert.rejects(resolveDevToolsPort({}), {
      message:
        "No browser profile given. Set AGENT_BROWSER_PROFILE, pass --profile <dir>, or set CDP_PORT.",
    });
  } finally {
    if (previousProfile !== undefined) process.env.AGENT_BROWSER_PROFILE = previousProfile;
  }
});
