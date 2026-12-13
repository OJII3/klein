import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { Type } from "typebox";

import { createTempDir } from "../../testing/temp-dir";
import { JsonFileStore, JsonRecordStore, WriteQueue } from "./json-file-store";
import { isRecord } from "../kernel/type-guards";

const stateSchema = Type.Object(
  { greeting: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);

function createStore(path: string): JsonFileStore<{ greeting: string }> {
  return new JsonFileStore({
    path,
    schema: stateSchema,
    label: "Greetings",
    initial: () => ({ greeting: "hello" }),
    parse: (value) => value,
  });
}

test("JsonFileStore loads an existing file and writes it back unchanged in format", async () => {
  await using temp = await createTempDir("klein-json-file-store-");
  const path = join(temp.path, "state.json");
  const original = `${JSON.stringify({ greeting: "saved" }, undefined, 2)}\n`;
  await writeFile(path, original, "utf8");

  const store = createStore(path);
  assert.deepEqual(await store.load(), { greeting: "saved" });

  await store.update((state) => ({ greeting: state.greeting }));
  assert.equal(await readFile(path, "utf8"), original);
});

test("JsonFileStore falls back to the initial state and quarantines a corrupt file", async () => {
  await using temp = await createTempDir("klein-json-file-store-");
  const path = join(temp.path, "state.json");
  await writeFile(path, "{not json", "utf8");

  const store = createStore(path);
  assert.deepEqual(await store.load(), { greeting: "hello" });
  assert.deepEqual(await readdir(temp.path), ["corrupt"]);
});

test("JsonFileStore with throwOnInvalid rejects invalid files without quarantining", async () => {
  await using temp = await createTempDir("klein-json-file-store-");
  const path = join(temp.path, "state.json");
  await writeFile(path, "{not json", "utf8");
  const store = new JsonFileStore({
    path,
    schema: stateSchema,
    label: "Greetings",
    initial: () => ({ greeting: "hello" }),
    parse: (value) => value,
    throwOnInvalid: true,
  });

  await assert.rejects(store.load(), /are not valid JSON/u);
  assert.equal(await readFile(path, "utf8"), "{not json");
});

test("JsonFileStore serializes queued writes in order", async () => {
  await using temp = await createTempDir("klein-json-file-store-");
  const path = join(temp.path, "state.json");
  const store = createStore(path);
  await store.load();

  await Promise.all([
    store.update(() => ({ greeting: "first" })),
    store.update(() => ({ greeting: "second" })),
  ]);

  assert.equal(store.getState().greeting, "second");
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")) as unknown, { greeting: "second" });
});

test("JsonRecordStore round-trips records and quarantines invalid ones", async () => {
  await using temp = await createTempDir("klein-json-record-store-");
  const directory = join(temp.path, "records");
  const records = new JsonRecordStore<{ id: string; greeting: string }>({
    directory,
    parse: (value) => {
      if (!isRecord(value) || typeof value.id !== "string" || typeof value.greeting !== "string") {
        throw new Error("invalid record");
      }
      return { id: value.id, greeting: value.greeting };
    },
    keyOf: (record) => record.id,
  });

  await records.save({ id: "a/b", greeting: "hello" });
  assert.deepEqual(await records.get("a/b"), { id: "a/b", greeting: "hello" });
  assert.deepEqual(await records.listAll(), [{ id: "a/b", greeting: "hello" }]);

  await writeFile(join(directory, "broken.json"), "{not json", "utf8");
  assert.deepEqual(await records.listAll(), [{ id: "a/b", greeting: "hello" }]);

  assert.equal(await records.delete("a/b"), true);
  assert.equal(await records.delete("a/b"), false);
});

test("WriteQueue continues after a failed operation", async () => {
  const queue = new WriteQueue();
  const order: string[] = [];
  const failing = queue.enqueue(async () => {
    order.push("first");
    throw new Error("boom");
  });
  const succeeding = queue.enqueue(async () => {
    order.push("second");
    return "done";
  });

  await assert.rejects(failing, /boom/u);
  assert.equal(await succeeding, "done");
  assert.deepEqual(order, ["first", "second"]);
});
