import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import test from "node:test";
import { join } from "node:path";

import { createPiSessionManager } from "@runtime/pi/pi-agent-runtime";
import { isRecord, parseJson } from "@shared/kernel/type-guards";
import { createWebUiApp } from "@klein/webui-api";
import { PinoJsonlReader } from "./pino-jsonl-reader";
import { PiSessionReader } from "./pi/pi-session-reader";
import { PiToolUsageReader } from "./pi/pi-tool-usage-reader";
import { createTempDir } from "../../../testing/temp-dir";

test("serves health, logs, Pi sessions, and scoped memory through Elysia", async () => {
  await using temp = await createTempDir("klein-webui-");
  const rootDirectory = temp.path;

  const logDirectory = join(rootDirectory, "logs");
  await mkdir(join(logDirectory, "pino"), { recursive: true });
  await writeFile(
    join(logDirectory, "pino", "2026-09-11.jsonl"),
    `${JSON.stringify({ event: "test_event", level: 30, msg: "hello", time: 1000 })}\n`,
  );

  const agentDirectory = join(rootDirectory, "pi");
  const sessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  sessionManager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
  sessionManager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "hello back" }],
    api: "openai-completions",
    provider: "opencode-go",
    model: "kimi-k3",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  });
  const sessionId = sessionManager.getSessionId();

  const channelNames = {
    read: async () => new Map([["123", "general"]]),
  };
  const app = createWebUiApp({
    channelNames,
    guildNames: {
      read: async () => new Map([["guild-a", "テストサーバー"]]),
    },
    displayName: "Klein",
    memory: {
      listScopes: async () => [
        {
          entryCount: 1,
          scope: { type: "guild", guildId: "guild-a" },
          updatedAt: "2026-09-11T00:00:00.000Z",
        },
      ],
      readGuild: async (guildId) => ({
        files: [
          {
            content: "# MEMORY.md\n\n## Facts\n\n- ギルドの事実\n",
            facts: ["ギルドの事実"],
            preferences: [],
            scope: { type: "guild" as const },
            updatedAt: "2026-09-11T00:00:00.000Z",
          },
        ],
        guildId,
      }),
    },
    memoryEditor: {
      writeFile: async (guildId, scope, content) => {
        assert.equal(guildId, "guild-a");
        assert.deepEqual(scope, { type: "guild" });
        assert.match(content, /更新後の事実/u);
      },
      deleteFile: async (guildId, scope) => {
        assert.equal(guildId, "guild-a");
        assert.deepEqual(scope, { type: "guild" });
      },
    },
    userMemory: {
      list: async () => [
        {
          discordId: "alice",
          displayName: "Alice",
          impression: 12,
          summary: "要約",
          updatedAt: "2026-09-11T00:00:00.000Z",
          userId: "123",
        },
      ],
      read: async (userId) =>
        userId === "123"
          ? {
              discordId: "alice",
              displayName: "Alice",
              facts: "- birthday: 2000-01-02",
              history: "なし",
              inCommon: "なし",
              impression: 12,
              recent: "なし",
              strengthening: "なし",
              summary: "要約",
              updatedAt: "2026-09-11T00:00:00.000Z",
            }
          : undefined,
    },
    userMemoryEditor: {
      delete: async (userId) => userId === "123",
    },
    piSessions: new PiSessionReader(agentDirectory, channelNames),
    pinoLogs: new PinoJsonlReader(logDirectory),
    toolUsage: new PiToolUsageReader(agentDirectory),
    proactivity: {
      read: async () => ({
        signals: [
          {
            id: "signal-1",
            channelId: "123",
            accessScope: "owner:1",
            audience: "owner",
            source: { kind: "watch", ref: "watch-1" },
            topic: "weather",
            title: "雨の予報",
            summary: "雨が降りそう",
            urgency: "today",
            observedAt: "2026-09-11T00:00:00.000Z",
            status: "queued",
            deliveryMode: "attach",
          },
        ],
        signalsTruncated: false,
        goals: [],
        followUps: [
          {
            id: "follow-up-1",
            channelId: "123",
            accessScope: "owner:1",
            subject: "天気を確認する",
            watcher: { kind: "watch", id: "watch-1" },
            cadenceLabel: "5分ごと",
            status: "active",
            createdAt: "2026-09-11T00:00:00.000Z",
            updatedAt: "2026-09-11T00:00:00.000Z",
          },
        ],
        preferences: [
          {
            key: "user-1",
            scope: "user",
            userId: "1",
            delivery: { defaultMode: "attach" },
            topics: [],
            notes: ["短く"],
          },
        ],
      }),
    },
  });

  const health = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(health.status, 200);
  assert.deepEqual(await readJson(health), { ok: true });

  const meta = await app.handle(new Request("http://localhost/api/meta"));
  assert.equal(meta.status, 200);
  assert.deepEqual(await readJson(meta), { displayName: "Klein" });

  const channels = await app.handle(new Request("http://localhost/api/channels"));
  assert.equal(channels.status, 200);
  assert.deepEqual(await readJson(channels), {
    items: [{ channelId: "123", name: "general" }],
  });

  const guilds = await app.handle(new Request("http://localhost/api/guilds"));
  assert.equal(guilds.status, 200);
  assert.deepEqual(await readJson(guilds), {
    items: [{ guildId: "guild-a", name: "テストサーバー" }],
  });

  const logs = await app.handle(new Request("http://localhost/api/logs?limit=1"));
  assert.equal(logs.status, 200);
  const logsBody = assertRecord(await readJson(logs));
  assert.equal(assertRecord(assertArray(logsBody.items)[0]).kind, "test_event");

  const tools = await app.handle(new Request("http://localhost/api/tools"));
  assert.equal(tools.status, 200);
  assert.deepEqual(await readJson(tools), {
    daily: [],
    mcpServers: [],
    sessionCount: 1,
    tools: [],
    totalCalls: 0,
    totalErrors: 0,
  });

  for (const scope of ["conversation", "worker", "coding", "standalone", "all"]) {
    const scopedTools = await app.handle(
      new Request(`http://localhost/api/tools?days=7&tzOffsetMinutes=540&scope=${scope}`),
    );
    assert.equal(scopedTools.status, 200);
    const scopedToolsBody = assertRecord(await readJson(scopedTools));
    assert.equal(assertArray(scopedToolsBody.daily).length, 7);
  }

  const invalidTools = await app.handle(new Request("http://localhost/api/tools?days=0"));
  assert.equal(invalidTools.status, 422);

  const proactivity = await app.handle(new Request("http://localhost/api/proactivity"));
  assert.equal(proactivity.status, 200);
  assert.deepEqual(await readJson(proactivity), {
    enabled: true,
    signals: [
      {
        id: "signal-1",
        channelId: "123",
        accessScope: "owner:1",
        audience: "owner",
        source: { kind: "watch", ref: "watch-1" },
        topic: "weather",
        title: "雨の予報",
        summary: "雨が降りそう",
        urgency: "today",
        observedAt: "2026-09-11T00:00:00.000Z",
        status: "queued",
        deliveryMode: "attach",
      },
    ],
    signalsTruncated: false,
    followUps: [
      {
        id: "follow-up-1",
        channelId: "123",
        accessScope: "owner:1",
        subject: "天気を確認する",
        watcher: { kind: "watch", id: "watch-1" },
        cadenceLabel: "5分ごと",
        status: "active",
        createdAt: "2026-09-11T00:00:00.000Z",
        updatedAt: "2026-09-11T00:00:00.000Z",
      },
    ],
    goals: [],
    preferences: [
      {
        key: "user-1",
        scope: "user",
        userId: "1",
        delivery: { defaultMode: "attach" },
        topics: [],
        notes: ["短く"],
      },
    ],
  });

  const sessions = await app.handle(new Request("http://localhost/api/sessions"));
  assert.equal(sessions.status, 200);
  const sessionList = assertRecord(await readJson(sessions));
  const sessionItems = assertArray(sessionList.items);
  assert.equal(sessionItems.length, 1);
  const firstSession = assertRecord(sessionItems[0]);
  assert.equal(firstSession.id, sessionId);
  assert.equal(firstSession.firstMessage, "hello");
  assert.equal(firstSession.channelName, "general");
  assert.equal(sessionList.nextCursor, null);

  const detail = await app.handle(new Request(`http://localhost/api/sessions/${sessionId}`));
  assert.equal(detail.status, 200);
  const detailBody = assertRecord(await readJson(detail));
  assert.equal(assertArray(detailBody.items).length, 2);
  assert.equal(detailBody.nextCursor, null);

  const firstSessionPage = await app.handle(
    new Request(`http://localhost/api/sessions/${sessionId}?limit=1`),
  );
  assert.equal(firstSessionPage.status, 200);
  const firstSessionPageBody = assertRecord(await readJson(firstSessionPage));
  assert.equal(assertRecord(assertArray(firstSessionPageBody.items)[0]).summary, "hello back");
  const firstNextCursor = assertString(firstSessionPageBody.nextCursor);

  const secondSessionPage = await app.handle(
    new Request(
      `http://localhost/api/sessions/${sessionId}?limit=1&cursor=${encodeURIComponent(firstNextCursor)}`,
    ),
  );
  assert.equal(secondSessionPage.status, 200);
  const secondSessionPageBody = assertRecord(await readJson(secondSessionPage));
  assert.equal(assertRecord(assertArray(secondSessionPageBody.items)[0]).summary, "hello");

  const memoryGuilds = await app.handle(new Request("http://localhost/api/memory"));
  assert.equal(memoryGuilds.status, 200);
  assert.deepEqual(await readJson(memoryGuilds), {
    enabled: true,
    items: [
      {
        entryCount: 1,
        scope: { type: "guild", guildId: "guild-a" },
        updatedAt: "2026-09-11T00:00:00.000Z",
      },
    ],
    userMemoryEnabled: true,
    users: [
      {
        discordId: "alice",
        displayName: "Alice",
        impression: 12,
        summary: "要約",
        updatedAt: "2026-09-11T00:00:00.000Z",
        userId: "123",
      },
    ],
  });

  const userMemory = await app.handle(new Request("http://localhost/api/memory/user/123"));
  assert.equal(userMemory.status, 200);
  const userMemoryBody = assertRecord(await readJson(userMemory));
  assert.equal(assertRecord(userMemoryBody.memory).displayName, "Alice");

  const missingUserMemory = await app.handle(new Request("http://localhost/api/memory/user/999"));
  assert.equal(missingUserMemory.status, 404);

  const deletedUserMemory = await app.handle(
    new Request("http://localhost/api/memory/user/123", {
      method: "DELETE",
      headers: { origin: "http://localhost" },
    }),
  );
  assert.equal(deletedUserMemory.status, 200);
  assert.deepEqual(await readJson(deletedUserMemory), { deleted: true });

  const missingDeletedUserMemory = await app.handle(
    new Request("http://localhost/api/memory/user/999", {
      method: "DELETE",
      headers: { origin: "http://localhost" },
    }),
  );
  assert.equal(missingDeletedUserMemory.status, 404);

  const memory = await app.handle(new Request("http://localhost/api/memory/guild/guild-a"));
  assert.equal(memory.status, 200);
  const memoryBody = assertRecord(await readJson(memory));
  assert.equal(memoryBody.guildId, "guild-a");
  const memoryFile = assertRecord(assertArray(memoryBody.files)[0]);
  assert.deepEqual(memoryFile.facts, ["ギルドの事実"]);
  assert.match(assertString(memoryFile.content), /# MEMORY\.md/u);

  const savedMemory = await app.handle(
    new Request("http://localhost/api/memory/guild/guild-a/file", {
      method: "PUT",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({
        content: "# MEMORY.md\n\n## Facts\n\n- 更新後の事実\n",
        scope: { type: "guild" },
      }),
    }),
  );
  assert.equal(savedMemory.status, 200);
  assert.deepEqual(await readJson(savedMemory), { saved: true });

  const deletedMemory = await app.handle(
    new Request("http://localhost/api/memory/guild/guild-a/file", {
      method: "DELETE",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ scope: { type: "guild" } }),
    }),
  );
  assert.equal(deletedMemory.status, 200);
  assert.deepEqual(await readJson(deletedMemory), { deleted: true });

  const invalidMemory = await app.handle(new Request("http://localhost/api/memory/guild/guild.a"));
  assert.equal(invalidMemory.status, 422);

  const invalidUserMemory = await app.handle(
    new Request("http://localhost/api/memory/user/not-a-snowflake"),
  );
  assert.equal(invalidUserMemory.status, 422);

  const invalidDeletedUserMemory = await app.handle(
    new Request("http://localhost/api/memory/user/not-a-snowflake", {
      method: "DELETE",
      headers: { origin: "http://localhost" },
    }),
  );
  assert.equal(invalidDeletedUserMemory.status, 422);

  const invalid = await app.handle(new Request("http://localhost/api/logs?limit=0"));
  assert.equal(invalid.status, 422);

  const invalidSession = await app.handle(
    new Request(`http://localhost/api/sessions/${sessionId}?limit=0`),
  );
  assert.equal(invalidSession.status, 422);

  const invalidSessionListCursor = await app.handle(
    new Request("http://localhost/api/sessions?cursor=bad"),
  );
  assert.equal(invalidSessionListCursor.status, 400);
});

async function readJson(response: Response): Promise<unknown> {
  return parseJson(await response.text());
}

function assertRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    assert.fail("Expected JSON object");
  }
  return value;
}

function assertArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    assert.fail("Expected JSON array");
  }
  return value;
}

function assertString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    assert.fail("Expected non-empty string");
  }
  return value;
}
