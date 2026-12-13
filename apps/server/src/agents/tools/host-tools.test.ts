import assert from "node:assert/strict";
import test from "node:test";

import { createStubExtensionToolContext } from "../../testing/test-stubs";
import type { HostCommandLocation } from "@modules/host-tooling/ports/host-command-probe";
import { isRecord } from "@shared/kernel/type-guards";
import { createHostTools } from "./host-tools";

function textOf(result: { content: readonly unknown[] }): string {
  const block = result.content[0];
  return isRecord(block) && block.type === "text" && typeof block.text === "string"
    ? block.text
    : "";
}

test("host_tools returns the worker-path, elsewhere, and missing groups", async () => {
  const tools = createHostTools({
    locate(command): HostCommandLocation {
      if (command === "gog" || command === "gh") return "worker-path";
      if (command === "colab-mcp") return "nix-profile";
      return "missing";
    },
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
  assert.match(text, /^Installed outside the worker PATH .*`colab-mcp`\.$/mu);
  assert.match(text, /^Not installed here: .+/mu);
  assert.ok(result.details.available.includes("gog"));
  assert.ok(result.details.available.includes("gh"));
  assert.deepEqual(result.details.installedElsewhere, ["colab-mcp"]);
  assert.ok(result.details.missing.includes("ffmpeg"));
});
