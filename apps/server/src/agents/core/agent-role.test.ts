import assert from "node:assert/strict";
import test from "node:test";

import {
  assertSilentToolsAllowed,
  assertSurfaceToolsAllowed,
  findSilentTool,
  findSurfaceTool,
  resolveAgentPolicy,
} from "./agent-role";

test("conversation agents own the surface and live with the conversation", () => {
  assert.deepEqual(resolveAgentPolicy({ kind: "conversation" }), {
    surface: "owner",
    lifetime: "conversation",
    assistantText: "none",
  });
});

test("workers return results to the conversation agent", () => {
  assert.deepEqual(resolveAgentPolicy({ kind: "worker", workerId: "worker-1" }), {
    surface: "none",
    lifetime: "task",
    assistantText: "caller",
  });
});

test("standalone agents return results to their caller", () => {
  assert.deepEqual(resolveAgentPolicy({ kind: "standalone" }), {
    surface: "none",
    lifetime: "call",
    assistantText: "caller",
  });
});

test("only conversation agents may hold a surface tool", () => {
  assert.doesNotThrow(() =>
    assertSurfaceToolsAllowed({ kind: "conversation" }, [{ name: "discord_send", surface: true }]),
  );
  assert.doesNotThrow(() =>
    assertSurfaceToolsAllowed({ kind: "conversation" }, [{ name: "discord_ask", surface: true }]),
  );
  assert.throws(
    () =>
      assertSurfaceToolsAllowed({ kind: "worker", workerId: "worker-1" }, [
        { name: "discord_send", surface: true },
      ]),
    /worker agent role may not use the surface tool discord_send/,
  );
  assert.throws(
    () =>
      assertSurfaceToolsAllowed({ kind: "worker", workerId: "worker-1" }, [
        { name: "discord_ask", surface: true },
      ]),
    /worker agent role may not use the surface tool discord_ask/,
  );
  assert.throws(
    () =>
      assertSurfaceToolsAllowed({ kind: "standalone" }, [{ name: "discord_speak", surface: true }]),
    /standalone agent role may not use the surface tool discord_speak/,
  );
});

test("non-surface tools are allowed for every role", () => {
  assert.equal(
    findSurfaceTool({ kind: "standalone" }, [{ name: "read" }, { name: "write" }]),
    undefined,
  );
});

test("a tool is a surface tool only when it declares itself", () => {
  assert.equal(findSurfaceTool({ kind: "standalone" }, [{ name: "discord_send" }]), undefined);
});

test("only conversation agents may hold a silent tool", () => {
  assert.doesNotThrow(() =>
    assertSilentToolsAllowed({ kind: "conversation" }, [{ name: "discord_silent", silent: true }]),
  );
  assert.throws(
    () =>
      assertSilentToolsAllowed({ kind: "worker", workerId: "worker-1" }, [
        { name: "discord_silent", silent: true },
      ]),
    /worker agent role may not use the silent tool discord_silent/,
  );
  assert.throws(
    () =>
      assertSilentToolsAllowed({ kind: "standalone" }, [{ name: "discord_silent", silent: true }]),
    /standalone agent role may not use the silent tool discord_silent/,
  );
});

test("silent tools resolve only for non-owner roles and only when declared", () => {
  assert.equal(
    findSilentTool({ kind: "conversation" }, [{ name: "discord_silent", silent: true }]),
    undefined,
  );
  assert.equal(
    findSilentTool({ kind: "worker", workerId: "worker-1" }, [
      { name: "discord_silent", silent: true },
    ]),
    "discord_silent",
  );
  assert.equal(findSilentTool({ kind: "standalone" }, [{ name: "discord_silent" }]), undefined);
});
