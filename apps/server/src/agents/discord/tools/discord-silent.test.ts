import assert from "node:assert/strict";
import test from "node:test";
import { Type } from "typebox";

import { createStubExtensionToolContext } from "../../../testing/test-stubs";
import { createDiscordSilentTool } from "./discord-silent";

test("declares discord_silent as a direct non-surface silent tool", () => {
  const tool = createDiscordSilentTool();

  assert.equal(tool.name, "discord_silent");
  assert.equal(tool.label, "Stay Silent in Discord");
  assert.equal(tool.exposure, "direct");
  assert.equal(tool.silent, true);
  assert.equal("surface" in tool, false);
  assert.equal("primarySurface" in tool, false);
  assert.deepEqual(tool.parameters, Type.Object({}));
});

test("marks the turn silent", async () => {
  const tool = createDiscordSilentTool();

  const result = await tool.execute(
    "tool-call",
    {},
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );

  assert.deepEqual(result.content, [
    {
      type: "text",
      text: "This turn is marked silent. End the turn now.",
    },
  ]);
  assert.deepEqual(result.details, {});
});
