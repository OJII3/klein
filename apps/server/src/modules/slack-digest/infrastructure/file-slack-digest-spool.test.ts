import assert from "node:assert/strict";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createTempDir } from "../../../testing/temp-dir";
import { FileSlackDigestSpool } from "./file-slack-digest-spool";

function createDigest(messageId: string): unknown {
  return {
    version: 1,
    postedAt: "2026-12-11T23:10:03+09:00",
    discordChannelId: "1201131534044901376",
    discordMessageId: messageId,
    items: [{ channel: "c", speaker: "s", at: "a", quote: `quote ${messageId}` }],
  };
}

test("lists top-level json files in name order and ignores other entries", async () => {
  await using temp = await createTempDir("klein-slack-digest-spool-");
  const spool = new FileSlackDigestSpool(temp.path);
  await writeFile(join(temp.path, "222.json"), JSON.stringify(createDigest("222222222222222222")));
  await writeFile(join(temp.path, "111.json"), JSON.stringify(createDigest("111111111111111111")));
  await writeFile(join(temp.path, "notes.txt"), "ignored");
  await mkdir(join(temp.path, "nested"));
  await writeFile(
    join(temp.path, "nested", "333.json"),
    JSON.stringify(createDigest("333333333333333333")),
  );

  const pending = await spool.listPending();
  assert.deepEqual(
    pending.map((entry) => entry.digest.discordMessageId),
    ["111111111111111111", "222222222222222222"],
  );
});

test("quarantines corrupt json and skips it", async () => {
  await using temp = await createTempDir("klein-slack-digest-spool-");
  const spool = new FileSlackDigestSpool(temp.path);
  await writeFile(join(temp.path, "broken.json"), "{not json");
  await writeFile(join(temp.path, "invalid.json"), JSON.stringify({ version: 2 }));

  assert.deepEqual(await spool.listPending(), []);
  assert.equal((await readdir(join(temp.path, "corrupt"))).length, 2);
  assert.deepEqual(
    (await readdir(temp.path)).filter((name) => name.endsWith(".json")),
    [],
  );
});

test("markProcessed moves the digest into processed", async () => {
  await using temp = await createTempDir("klein-slack-digest-spool-");
  const spool = new FileSlackDigestSpool(temp.path);
  const path = join(temp.path, "123.json");
  await writeFile(path, JSON.stringify(createDigest("123456789012345678")));
  const [entry] = await spool.listPending();
  assert.ok(entry);

  await spool.markProcessed(entry);

  assert.deepEqual(await spool.listPending(), []);
  assert.deepEqual(await readdir(join(temp.path, "processed")), ["123.json"]);
});
