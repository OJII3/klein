import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createTempDir } from "../../../testing/temp-dir";
import { FileDiscordDmAccessStore } from "./file-discord-dm-access-store";

test("loads allow and deny decisions with their timestamps", async () => {
  await using temp = await createTempDir("klein-discord-dm-access-");
  const filePath = join(temp.path, "discord-dm-access.json");
  await writeFile(
    filePath,
    JSON.stringify({
      users: {
        "100": { decision: "allow", decidedAt: "2026-12-03T12:00:00.000Z" },
        "200": { decision: "deny", decidedAt: "2026-12-03T12:01:00.000Z" },
      },
    }),
  );

  const store = new FileDiscordDmAccessStore(filePath);
  await store.load();

  assert.equal(store.get("100"), "allow");
  assert.equal(store.get("200"), "deny");
  assert.equal(store.get("300"), undefined);
});

test("persists decisions and restores them after a reload", async () => {
  await using temp = await createTempDir("klein-discord-dm-access-");
  const filePath = join(temp.path, "discord-dm-access.json");
  const store = new FileDiscordDmAccessStore(filePath);
  await store.load();

  await store.set("100", "allow", "2026-12-03T12:00:00.000Z");
  await store.set("200", "deny", Date.parse("2026-12-03T12:01:00.000Z"));

  const reloaded = new FileDiscordDmAccessStore(filePath);
  await reloaded.load();
  assert.equal(reloaded.get("100"), "allow");
  assert.equal(reloaded.get("200"), "deny");
});

test("quarantines an invalid decision file", async () => {
  await using temp = await createTempDir("klein-discord-dm-access-");
  const filePath = join(temp.path, "discord-dm-access.json");
  const store = new FileDiscordDmAccessStore(filePath);

  await writeFile(filePath, JSON.stringify({ users: { "100": { decision: "maybe" } } }));
  await store.load();

  assert.equal(store.get("100"), undefined);
  assert.deepEqual(await readdir(temp.path), ["corrupt"]);
});
