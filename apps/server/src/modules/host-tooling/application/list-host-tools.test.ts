import assert from "node:assert/strict";
import { chmod, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { HOST_TOOL_CATALOG } from "../domain/host-tool-catalog";
import {
  MAX_LISTED_HOST_TOOLS,
  renderHostToolListing,
  type HostToolListing,
} from "../domain/host-tool-listing";
import { PathHostCommandProbe } from "../infrastructure/path-host-command-probe";
import { createTempDir } from "../../../testing/temp-dir";
import { listHostTools } from "./list-host-tools";

async function installCommands(directory: string, commands: readonly string[]): Promise<void> {
  for (const command of commands) {
    const path = join(directory, command);
    await writeFile(path, "#!/bin/sh\n", { mode: 0o755 });
    await chmod(path, 0o755);
  }
}

function listingFromCatalog(count: number): HostToolListing {
  return {
    available: HOST_TOOL_CATALOG.slice(0, count),
    installedElsewhere: [],
    missing: HOST_TOOL_CATALOG.slice(count).map((entry) => entry.command),
  };
}

test("lists worker-path, nix-profile, and missing commands on a faked PATH", async () => {
  await using workerPath = await createTempDir("klein-host-tools-path-");
  await using nixProfile = await createTempDir("klein-host-tools-profile-");
  await installCommands(workerPath.path, ["gog", "gh"]);
  await installCommands(nixProfile.path, ["ffmpeg", "rg"]);

  const listing = listHostTools(new PathHostCommandProbe(workerPath.path, nixProfile.path));

  assert.deepEqual(
    listing.available.map((entry) => entry.command),
    ["gog", "gh"],
  );
  assert.deepEqual(listing.installedElsewhere, ["ffmpeg", "rg"]);
  assert.ok(listing.missing.includes("ghq"));
  assert.ok(listing.missing.includes("agent-browser"));
  assert.ok(!listing.missing.includes("gog"));
  assert.ok(!listing.missing.includes("ffmpeg"));
});

test("renders gog and gh compactly without headings", async () => {
  await using workerPath = await createTempDir("klein-host-tools-path-");
  await using nixProfile = await createTempDir("klein-host-tools-profile-");
  await installCommands(workerPath.path, ["gog", "gh"]);

  const output = renderHostToolListing(
    listHostTools(new PathHostCommandProbe(workerPath.path, nixProfile.path)),
  );
  const lines = output.split("\n");

  assert.ok(lines.length <= 20);
  assert.ok(lines.every((line) => !line.startsWith("#")));
  assert.ok(lines.some((line) => line.startsWith("- `gog` — ")));
  assert.ok(lines.some((line) => line.startsWith("- `gh` — ")));
  assert.equal(lines.filter((line) => line.startsWith("- ")).length, 2);
  assert.ok(!lines.some((line) => line.startsWith("Installed outside the worker PATH")));
  assert.ok(lines.at(-2)?.startsWith("Not installed here: "));
  assert.equal(
    lines.at(-1),
    "Anything not listed can be checked with `command -v <tool>` in a worker.",
  );
});

test("renders installed-elsewhere before not-installed commands", async () => {
  await using workerPath = await createTempDir("klein-host-tools-path-");
  await using nixProfile = await createTempDir("klein-host-tools-profile-");
  await installCommands(workerPath.path, ["gog"]);
  await installCommands(nixProfile.path, ["ffmpeg"]);

  const lines = renderHostToolListing(
    listHostTools(new PathHostCommandProbe(workerPath.path, nixProfile.path)),
  ).split("\n");
  const outside = lines.findIndex((line) => line.startsWith("Installed outside the worker PATH"));
  const missing = lines.findIndex((line) => line.startsWith("Not installed here: "));

  assert.ok(outside >= 0);
  assert.ok(missing > outside);
  assert.match(
    lines[outside] ?? "",
    /^Installed outside the worker PATH \(use the absolute path, for example `~\/\.nix-profile\/bin\/ffmpeg`\): `ffmpeg`\.$/u,
  );
});

test("keeps the output at 20 lines or fewer when every catalog command exists", () => {
  const listing = listHostTools({ locate: () => "worker-path" });
  const output = renderHostToolListing(listing);
  const lines = output.split("\n");

  assert.equal(listing.available.length, HOST_TOOL_CATALOG.length);
  assert.equal(lines.filter((line) => line.startsWith("- ")).length, MAX_LISTED_HOST_TOOLS);
  assert.ok(lines.length <= 20);
  assert.ok(!output.includes("Not installed here:"));
  assert.ok(!output.includes("none."));
  assert.ok(!output.includes("Installed outside the worker PATH"));
  assert.match(
    lines.at(-2) ?? "",
    /Also present but not shown: `curl`, `rg`, `fd`, `nix`, `home-manager`\./u,
  );
});

test("does not leak absolute home paths or personal addresses", () => {
  const listing = listingFromCatalog(HOST_TOOL_CATALOG.length);
  const output = renderHostToolListing({
    ...listing,
    installedElsewhere: ["ffmpeg"],
  });
  const forbidden = [homedir(), "/home/", "/Users/"];
  for (const value of forbidden) {
    assert.ok(!output.includes(value), `Expected output to omit ${value}`);
  }
  assert.ok(output.includes("~/.nix-profile/bin/ffmpeg"));
  assert.doesNotMatch(output, /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu);
});

test("orders the listed tools by area", async () => {
  await using workerPath = await createTempDir("klein-host-tools-path-");
  await using nixProfile = await createTempDir("klein-host-tools-profile-");
  const commands = ["git", "tmux", "openscad", "agent-browser", "gh", "gog"];
  await installCommands(workerPath.path, commands);

  const lines = renderHostToolListing(
    listHostTools(new PathHostCommandProbe(workerPath.path, nixProfile.path)),
  ).split("\n");
  const order = ["gog", "gh", "agent-browser", "openscad", "tmux", "git"].map((command) =>
    lines.findIndex((line) => line.startsWith(`- \`${command}\` — `)),
  );

  assert.deepEqual(order, [0, 1, 2, 3, 4, 5]);
});
