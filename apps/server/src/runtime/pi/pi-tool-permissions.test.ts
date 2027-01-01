import assert from "node:assert/strict";
import test from "node:test";
import { ToolAuthorization } from "./pi-tool-permissions";

test("permission levels distinguish public, linked-user, and owner sessions", () => {
  const permissions = {
    tools: { overrides: { user_tool: "user", owner_tool: "owner", disabled: "deny" } },
    mcp: { servers: { user_server: "user", blocked: "deny" } },
  } as const;

  for (const [session, userAllowed, ownerAllowed] of [
    ["public", false, false],
    ["user", true, false],
    ["owner", true, true],
  ] as const) {
    const auth = new ToolAuthorization(session, permissions);
    assert.equal(auth.allowsTool("user_tool"), userAllowed);
    assert.equal(auth.allowsServer("user_server"), userAllowed);
    assert.equal(auth.allowsTool("owner_tool"), ownerAllowed);
    assert.equal(auth.allowsTool("mcp__obsidian__read_note"), ownerAllowed);
    assert.equal(auth.allowsTool("mcp__blocked__read_note"), false);
    assert.equal(auth.allowsTool("disabled"), false);
    assert.equal(auth.allowsTool("public_tool"), true);
  }
});

test("built-in servers default to a permission level and an explicit override wins", () => {
  const builtin = { agent_browser: "user" } as const;

  assert.equal(
    new ToolAuthorization("user", {}, undefined, builtin).allowsServer("agent_browser"),
    true,
  );
  assert.equal(
    new ToolAuthorization("public", {}, undefined, builtin).allowsServer("agent_browser"),
    false,
  );
  assert.equal(
    new ToolAuthorization(
      "owner",
      { mcp: { servers: { agent_browser: "deny" } } },
      undefined,
      builtin,
    ).allowsServer("agent_browser"),
    false,
  );
});

test("MCP resource calls check session permissions for exact servers and listings", () => {
  for (const [session, ownerAllowed] of [
    ["public", false],
    ["user", false],
    ["owner", true],
  ] as const) {
    const auth = new ToolAuthorization(session, {
      mcp: { servers: { docs: "allow", blocked: "deny" } },
    });
    auth.rememberServers(["docs", "obsidian", "blocked"]);
    assert.equal(auth.allowsResource({ server: "docs" }), true);
    assert.equal(auth.allowsResource({ server: "obsidian" }), ownerAllowed);
    assert.equal(auth.allowsResource({ server: "blocked" }), false);
    assert.equal(auth.allowsResource({}), true);
  }
});

test("public MCP resource listings exclude servers the session cannot connect to", () => {
  const auth = new ToolAuthorization("public", { mcp: { servers: { docs: "allow" } } });
  auth.rememberServers(["docs", "obsidian"]);
  assert.equal(auth.allowsResource({}), true);
  assert.equal(auth.allowsResource({ server: "docs" }), true);
  assert.equal(auth.allowsResource({ server: "obsidian" }), false);
});
