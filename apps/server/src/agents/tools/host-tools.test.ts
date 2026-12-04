import assert from "node:assert/strict";
import test from "node:test";

import { createStubExtensionToolContext } from "@agents/testing/test-stubs";
import { isRecord } from "@shared/type-guards";
import { createHostTools } from "./host-tools";

function textOf(result: { content: readonly unknown[] }): string {
  const block = result.content[0];
  return isRecord(block) && block.type === "text" && typeof block.text === "string"
    ? block.text
    : "";
}

test("host_tools returns the installed subset of the catalog", async () => {
  const tools = createHostTools({
    isExecutable: (command) => command === "gog" || command === "gh",
  });
  const tool = tools.find((candidate) => candidate.name === "host_tools");
  assert.ok(tool);
  assert.deepEqual(
    tools.map((candidate) => candidate.name),
    ["host_tools"],
  );

  const result = await tool.execute(
    "tool-call",
    {},
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  const text = textOf(result);

  assert.match(text, /^- `gog` — .+; `.+`/mu);
  assert.match(text, /^- `gh` — .+; `.+`/mu);
  assert.match(text, /^Not found here: .+/mu);
  assert.ok(result.details.available.includes("gog"));
  assert.ok(result.details.available.includes("gh"));
  assert.ok(result.details.missing.includes("colab-mcp"));
});
