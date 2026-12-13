import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { listPiSessionFiles, resolveToolUsageDirectories } from "./pi-session-files";
import { createTempDir } from "../../../../testing/temp-dir";

test("walks flat and per-key session directories for every tool usage scope", async () => {
  await using temp = await createTempDir("klein-session-files-");
  const agentDirectory = temp.path;
  const sessionsDirectory = join(agentDirectory, "sessions");

  const conversationDirectory = join(
    sessionsDirectory,
    "conversation",
    encodeURIComponent("discord-channel:1"),
  );
  const workerDirectory = join(sessionsDirectory, "worker", encodeURIComponent("worker-1"));
  const codingDirectory = join(sessionsDirectory, "coding");
  const standaloneDirectory = join(sessionsDirectory, "standalone", "memory-1");
  const directories = [
    conversationDirectory,
    workerDirectory,
    codingDirectory,
    standaloneDirectory,
  ];
  await Promise.all(directories.map((directory) => mkdir(directory, { recursive: true })));

  const conversationFile = join(conversationDirectory, "conversation.jsonl");
  const workerFile = join(workerDirectory, "worker.jsonl");
  const codingFile = join(codingDirectory, "coding.jsonl");
  const standaloneFile = join(standaloneDirectory, "standalone.jsonl");
  await Promise.all([
    writeFile(conversationFile, ""),
    writeFile(workerFile, ""),
    writeFile(codingFile, ""),
    writeFile(standaloneFile, ""),
    writeFile(join(codingDirectory, "notes.txt"), ""),
  ]);

  assert.deepEqual(await listPiSessionFiles(agentDirectory, "conversation"), [conversationFile]);
  assert.deepEqual(await listPiSessionFiles(agentDirectory, "coding"), [codingFile]);
  assert.deepEqual(await listPiSessionFiles(agentDirectory, "standalone"), [standaloneFile]);
  assert.deepEqual(await listPiSessionFiles(agentDirectory, "all"), [
    codingFile,
    conversationFile,
    standaloneFile,
    workerFile,
  ]);
});

test("resolves each tool usage scope to its session directories", async () => {
  const agentDirectory = "/agent";
  const sessionsDirectory = join(agentDirectory, "sessions");

  assert.deepEqual(resolveToolUsageDirectories(agentDirectory, "worker"), [
    join(sessionsDirectory, "worker"),
  ]);
  assert.deepEqual(resolveToolUsageDirectories(agentDirectory, "all"), [
    join(sessionsDirectory, "conversation"),
    join(sessionsDirectory, "worker"),
    join(sessionsDirectory, "coding"),
    join(sessionsDirectory, "standalone"),
  ]);
});
