import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

import type { AgentTool } from "@agents/core/agent-tool";
import type { UserMemory } from "@modules/user-memory/domain/user-memory";
import { renderUserMemory } from "@modules/user-memory/infrastructure/markdown-user-memory-format";
import { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import { createTempDir } from "../../../../testing/temp-dir";
import { createStubExtensionToolContext } from "@runtime/pi/pi-test-helpers";
import {
  PiUserMemoryAgent,
  USER_MEMORY_AGENT_SYSTEM_PROMPT,
  type UserMemoryAgentSessionFactory,
} from "./pi-user-memory-agent";

const userId = "123456789012345678";
const identity = { username: "alice", displayName: "Alice" } as const;

async function createMemory(tempPath: string): Promise<{ directory: string; memory: UserMemory }> {
  const directory = join(tempPath, "memory");
  const store = new MarkdownUserMemoryStore(directory);
  const memory = await store.ensure(userId, identity);
  return { directory, memory };
}

function createAgent(
  directory: string,
  sessionFactory: UserMemoryAgentSessionFactory,
): PiUserMemoryAgent {
  return new PiUserMemoryAgent({
    directory,
    sessionFactory,
  });
}

function textOf(result: { content: readonly { type: string; text?: string }[] }): string {
  const first = result.content[0];
  return first?.type === "text" ? (first.text ?? "") : "";
}

function isToolDefinition(tool: AgentTool): tool is ToolDefinition {
  return "execute" in tool && typeof tool.execute === "function";
}

test("reads and writes a relative memory filename when the session cwd differs", async () => {
  await using temp = await createTempDir("klein-user-memory-agent-");
  const { directory, memory } = await createMemory(temp.path);
  const otherDirectory = join(temp.path, "elsewhere");
  await mkdir(otherDirectory, { recursive: true });
  let tools: readonly AgentTool[] = [];
  const agent = new PiUserMemoryAgent({
    directory,
    factory: {
      async create(_definition, createdTools) {
        tools = createdTools;
        return {
          async prompt() {},
          dispose() {},
        };
      },
    },
  });

  assert.equal(await agent.process(userId, memory, []), undefined);

  const ctx = createStubExtensionToolContext({ cwd: otherDirectory });
  const tool = (name: string): ToolDefinition => {
    const found = tools.find((candidate) => candidate.name === name);
    assert.ok(found, `missing ${name} tool`);
    assert.ok(isToolDefinition(found), `${name} is not a tool definition`);
    return found;
  };

  const readResult = await tool("read").execute(
    "read-call",
    { path: `${userId}.md` },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(readResult), /discord_id:/u);

  const updated: UserMemory = { ...memory, summary: "Bunが好きなユーザー" };
  await tool("write").execute(
    "write-call",
    { path: `${userId}.md`, content: renderUserMemory(updated) },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(await readFile(join(directory, `${userId}.md`), "utf8"), renderUserMemory(updated));
});

test("lets the background agent write the memory file directly", async () => {
  await using temp = await createTempDir("klein-user-memory-agent-");
  const { directory, memory } = await createMemory(temp.path);
  let receivedPrompt = "";
  let disposed = false;
  const updated: UserMemory = {
    ...memory,
    summary: "Bunが好きなユーザー",
    facts: "- favorite: Bun",
  };
  const agent = createAgent(directory, async ({ directory: sessionDirectory, fileName }) => ({
    async prompt(text) {
      receivedPrompt = text;
      await writeFile(join(sessionDirectory, fileName), renderUserMemory(updated), "utf8");
    },
    dispose() {
      disposed = true;
    },
  }));

  const result = await agent.process(userId, memory, [
    {
      id: "message-1",
      channelId: "channel-1",
      channelName: "雑談",
      occurredAt: "2026-11-11T03:00:00.000Z",
      content: "Alice:\nBunが好き",
    },
  ]);

  assert.equal(result?.summary, "Bunが好きなユーザー");
  assert.equal(result?.facts, "- favorite: Bun");
  assert.match(receivedPrompt, /Update the memory file "123456789012345678\.md"/u);
  assert.match(receivedPrompt, /message-1/u);
  assert.match(receivedPrompt, /Bunが好き/u);
  assert.equal(disposed, true);
  assert.match(USER_MEMORY_AGENT_SYSTEM_PROMPT, /read, write, and edit/u);
});

test("instructs the curator to keep Recent to five bullets", () => {
  assert.match(USER_MEMORY_AGENT_SYSTEM_PROMPT, /## Recent/u);
  assert.match(USER_MEMORY_AGENT_SYSTEM_PROMPT, /at most 5 bullets/u);
  assert.match(USER_MEMORY_AGENT_SYSTEM_PROMPT, /Move stale entries to History/u);
});

test("returns undefined when the agent leaves the file untouched", async () => {
  await using temp = await createTempDir("klein-user-memory-agent-");
  const { directory, memory } = await createMemory(temp.path);
  const agent = createAgent(directory, async () => ({
    async prompt() {},
    dispose() {},
  }));

  assert.equal(await agent.process(userId, memory, []), undefined);
});

test("restores the previous file when the agent writes invalid markdown", async () => {
  await using temp = await createTempDir("klein-user-memory-agent-");
  const { directory, memory } = await createMemory(temp.path);
  const filePath = join(directory, `${userId}.md`);
  const original = await readFile(filePath, "utf8");
  const agent = createAgent(directory, async ({ directory: sessionDirectory, fileName }) => ({
    async prompt() {
      await writeFile(join(sessionDirectory, fileName), "not a memory file", "utf8");
    },
    dispose() {},
  }));

  await assert.rejects(agent.process(userId, memory, []), /Front matter is missing/u);
  assert.equal(await readFile(filePath, "utf8"), original);
});

test("prompts StandaloneAgentFactory directly with text and sandboxed tools", async () => {
  await using temp = await createTempDir("klein-user-memory-agent-");
  const { directory, memory } = await createMemory(temp.path);
  let receivedPrompt = "";
  let receivedToolNames: string[] = [];
  let disposed = false;
  const updated: UserMemory = {
    ...memory,
    summary: "Bunが好きなユーザー",
  };
  const agent = new PiUserMemoryAgent({
    directory,
    sessionId: "user-memory-test",
    factory: {
      async create(definition, tools, options) {
        assert.equal(definition.systemPrompt, USER_MEMORY_AGENT_SYSTEM_PROMPT);
        assert.equal(options.sessionKey, "user-memory-test");
        receivedToolNames = tools.map((tool) => tool.name).toSorted();
        return {
          async prompt(text) {
            receivedPrompt = text;
            await writeFile(join(directory, `${userId}.md`), renderUserMemory(updated), "utf8");
            return "updated";
          },
          dispose() {
            disposed = true;
          },
        };
      },
    },
  });

  const result = await agent.process(userId, memory, [
    {
      id: "message-1",
      channelId: "channel-1",
      channelName: "雑談",
      occurredAt: "2026-11-11T03:00:00.000Z",
      content: "Alice:\nBunが好き",
    },
  ]);

  assert.deepEqual(receivedToolNames, ["edit", "read", "write"]);
  assert.match(receivedPrompt, /^Update the memory file "123456789012345678\.md"/u);
  assert.equal(result?.summary, "Bunが好きなユーザー");
  assert.equal(disposed, true);
});

test("curator prompt contains the memory compaction rules", () => {
  assert.match(USER_MEMORY_AGENT_SYSTEM_PROMPT, /at most the 15 most recent entries/u);
  assert.match(USER_MEMORY_AGENT_SYSTEM_PROMPT, /at most 5 dated digest lines/u);
  assert.match(USER_MEMORY_AGENT_SYSTEM_PROMPT, /deduplicated by key/u);
  assert.match(USER_MEMORY_AGENT_SYSTEM_PROMPT, /at most 30 lines/u);
});
