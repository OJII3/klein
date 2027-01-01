import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { renderDiscordCommandsReference } from "./discord-commands-reference.ts";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const referencePath = join(
  repositoryRoot,
  "config/skills/capability-guide/references/discord-commands.md",
);

test("keeps the Discord command reference current", async () => {
  const actual = await readFile(referencePath, "utf8");

  assert.equal(
    actual,
    renderDiscordCommandsReference(),
    "The Discord command reference is stale. Run `bun run generate:discord-commands` and commit the result.",
  );
});
