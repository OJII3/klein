import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";

import { createRestrictedReadExtension, createRestrictedReadTool } from "./restricted-read-tool";

type RestrictedReadTool = ReturnType<typeof createRestrictedReadTool>;

async function withTempDir(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "klein-restricted-read-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function withReadRoots(
  run: (directory: string, tool: RestrictedReadTool) => Promise<void>,
): Promise<void> {
  await withTempDir(async (directory) => {
    await mkdir(join(directory, "demo", "references"), { recursive: true });
    await writeFile(join(directory, "demo", "SKILL.md"), "line 1\nline 2\nline 3", "utf8");
    await writeFile(join(directory, "demo", "references", "notes.md"), "notes", "utf8");
    await run(directory, createRestrictedReadTool({ roots: directory }));
  });
}

// Why: The restricted read tool only reads the working directory from the Pi tool context.
function isExtensionToolContext(value: unknown): value is ExtensionToolContext {
  return typeof value === "object" && value !== null && "cwd" in value;
}

function createStubToolContext(cwd: string): ExtensionToolContext {
  const candidate = { cwd };
  if (!isExtensionToolContext(candidate)) {
    throw new TypeError("Extension tool context stub must implement cwd");
  }
  return candidate;
}

// Why: The extension under test only registers a tool, so the stub implements registerTool().
function isExtensionApi(value: unknown): value is ExtensionAPI {
  return typeof value === "object" && value !== null && "registerTool" in value;
}

function createStubExtensionApi(onRegisterTool: (tool: RestrictedReadTool) => void): ExtensionAPI {
  const candidate = {
    registerTool(tool: RestrictedReadTool) {
      onRegisterTool(tool);
    },
  };
  if (!isExtensionApi(candidate)) {
    throw new TypeError("Extension API stub must implement registerTool()");
  }
  return candidate;
}

function textOf(result: {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return result.content[0]?.type === "text" ? (result.content[0].text ?? "") : "";
}

test("reads a restricted file by absolute or relative path", async () => {
  await withReadRoots(async (directory, tool) => {
    const ctx = createStubToolContext(directory);
    const absolute = await tool.execute(
      "call",
      { path: join(directory, "demo", "SKILL.md") },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(textOf(absolute), "line 1\nline 2\nline 3");

    const relative = await tool.execute(
      "call",
      { path: "demo/references/notes.md" },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(textOf(relative), "notes");
  });
});

test("supports offset and limit", async () => {
  await withReadRoots(async (directory, tool) => {
    const result = await tool.execute(
      "call",
      { path: join(directory, "demo", "SKILL.md"), offset: 2, limit: 1 },
      undefined,
      undefined,
      createStubToolContext(directory),
    );
    assert.equal(textOf(result), "line 2");
    assert.equal(result.details?.truncation?.truncated, false);
  });
});

test("rejects files outside the read roots", async () => {
  await withTempDir(async (directory) => {
    const root = join(directory, "root");
    const outsideFile = join(directory, "outside.md");
    await mkdir(root, { recursive: true });
    await writeFile(outsideFile, "outside", "utf8");
    const tool = createRestrictedReadTool({ roots: root });

    await assert.rejects(
      tool.execute(
        "call",
        { path: outsideFile },
        undefined,
        undefined,
        createStubToolContext(directory),
      ),
      /not readable/u,
    );
  });
});

test("rejects binary files", async () => {
  await withReadRoots(async (directory, tool) => {
    await writeFile(join(directory, "demo", "binary.bin"), Buffer.from([0, 1, 2]));
    await assert.rejects(
      tool.execute(
        "call",
        { path: join(directory, "demo", "binary.bin") },
        undefined,
        undefined,
        createStubToolContext(directory),
      ),
      /not text/u,
    );
  });
});

test("reports a missing read root", async () => {
  await withTempDir(async (directory) => {
    const tool = createRestrictedReadTool({ roots: join(directory, "missing-root") });
    await assert.rejects(
      tool.execute(
        "call",
        { path: "demo/SKILL.md" },
        undefined,
        undefined,
        createStubToolContext(directory),
      ),
      /Read root is not available/u,
    );
  });
});

test("reads files across multiple roots and rejects outside files", async () => {
  await withTempDir(async (directory) => {
    const profileDir = join(directory, "profile-skills");
    const sharedDir = join(directory, "shared-skills");
    const outsideFile = join(directory, "outside.md");
    await mkdir(join(profileDir, "voice"), { recursive: true });
    await mkdir(join(sharedDir, "coding-task", "playbooks"), { recursive: true });
    await writeFile(join(profileDir, "voice", "SKILL.md"), "profile", "utf8");
    await writeFile(join(sharedDir, "coding-task", "playbooks", "bug-fix.md"), "playbook", "utf8");
    await writeFile(outsideFile, "secret", "utf8");

    const tool = createRestrictedReadTool({
      roots: [join(directory, "missing-skills"), profileDir, sharedDir],
    });
    const ctx = createStubToolContext(directory);

    const fromProfile = await tool.execute(
      "call",
      { path: "voice/SKILL.md" },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(textOf(fromProfile), "profile");

    const fromSharedRelative = await tool.execute(
      "call",
      { path: "coding-task/playbooks/bug-fix.md" },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(textOf(fromSharedRelative), "playbook");

    const fromSharedAbsolute = await tool.execute(
      "call",
      { path: join(sharedDir, "coding-task", "playbooks", "bug-fix.md") },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(textOf(fromSharedAbsolute), "playbook");

    await assert.rejects(
      tool.execute("call", { path: outsideFile }, undefined, undefined, ctx),
      /not readable/u,
    );
  });
});

test("rejects symlinks that escape a read root", async () => {
  await withTempDir(async (directory) => {
    const root = join(directory, "root");
    const outsideFile = join(directory, "outside.md");
    await mkdir(root, { recursive: true });
    await writeFile(outsideFile, "secret", "utf8");
    await symlink(outsideFile, join(root, "escape.md"));
    const tool = createRestrictedReadTool({ roots: root });

    await assert.rejects(
      tool.execute(
        "call",
        { path: "escape.md" },
        undefined,
        undefined,
        createStubToolContext(directory),
      ),
      /not readable/u,
    );
  });
});

test("rejects files above the 256KB size cap", async () => {
  await withTempDir(async (directory) => {
    await writeFile(join(directory, "large.md"), "a".repeat(256 * 1024 + 1), "utf8");
    const tool = createRestrictedReadTool({ roots: directory });

    await assert.rejects(
      tool.execute(
        "call",
        { path: "large.md" },
        undefined,
        undefined,
        createStubToolContext(directory),
      ),
      /too large/u,
    );
  });
});

test("strips a leading @ from file paths", async () => {
  await withReadRoots(async (directory, tool) => {
    const ctx = createStubToolContext(directory);
    const relative = await tool.execute(
      "call",
      { path: "@demo/SKILL.md" },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(textOf(relative), "line 1\nline 2\nline 3");

    const absolute = await tool.execute(
      "call",
      { path: `@${join(directory, "demo", "references", "notes.md")}` },
      undefined,
      undefined,
      ctx,
    );
    assert.equal(textOf(absolute), "notes");
  });
});

test("resolves relative roots and paths from the Pi tool context cwd", async () => {
  await withTempDir(async (directory) => {
    await mkdir(join(directory, "skills", "demo"), { recursive: true });
    await writeFile(join(directory, "skills", "demo", "SKILL.md"), "from cwd", "utf8");
    const tool = createRestrictedReadTool({ roots: "skills" });

    const result = await tool.execute(
      "call",
      { path: "demo/SKILL.md" },
      undefined,
      undefined,
      createStubToolContext(directory),
    );
    assert.equal(textOf(result), "from cwd");
  });
});

test("returns built-in read truncation details", async () => {
  await withTempDir(async (directory) => {
    await writeFile(
      join(directory, "lines.md"),
      Array.from({ length: 5 }, (_, index) => `line ${index + 1}`).join("\n"),
      "utf8",
    );
    const tool = createRestrictedReadTool({ roots: directory, maxLines: 2 });

    const result = await tool.execute(
      "call",
      { path: "lines.md" },
      undefined,
      undefined,
      createStubToolContext(directory),
    );
    assert.equal(textOf(result), "line 1\nline 2\n… (truncated)");
    assert.equal(result.details?.truncation?.truncated, true);
    assert.equal(result.details?.truncation?.totalLines, 5);
    assert.equal(result.details?.truncation?.outputLines, 2);
    assert.equal(result.details?.truncation?.maxLines, 2);
  });
});

test("honors the configured output byte limit", async () => {
  await withTempDir(async (directory) => {
    await writeFile(join(directory, "lines.md"), "line 1\nline 2", "utf8");
    const tool = createRestrictedReadTool({ roots: directory, maxBytes: 10 });

    const result = await tool.execute(
      "call",
      { path: "lines.md" },
      undefined,
      undefined,
      createStubToolContext(directory),
    );
    assert.equal(textOf(result), "line 1\n… (truncated)");
    assert.equal(result.details?.truncation?.truncatedBy, "bytes");
    assert.equal(result.details?.truncation?.outputLines, 1);
  });
});

test("registers read through the extension factory with explicit prompt metadata", async () => {
  await withReadRoots(async (directory) => {
    let registered: RestrictedReadTool | undefined;
    const factory = createRestrictedReadExtension({ roots: directory });
    await factory(
      createStubExtensionApi((tool) => {
        registered = tool;
      }),
    );
    assert.ok(registered);
    assert.equal(registered.name, "read");
    assert.equal(
      registered.promptSnippet,
      "Read a text file from the configured readable directories",
    );
    assert.deepEqual(registered.promptGuidelines, [
      "Use read only for files under the configured readable directories.",
    ]);

    const result = await registered.execute(
      "call",
      { path: "demo/SKILL.md" },
      undefined,
      undefined,
      createStubToolContext(directory),
    );
    assert.equal(textOf(result), "line 1\nline 2\nline 3");
  });
});

test("uses a custom tool name in the definition and prompt guideline", async () => {
  let registered: RestrictedReadTool | undefined;
  const factory = createRestrictedReadExtension({ roots: "/tmp", toolName: "read_skill" });
  await factory(
    createStubExtensionApi((tool) => {
      registered = tool;
    }),
  );
  assert.ok(registered);
  assert.equal(registered.name, "read_skill");
  assert.deepEqual(registered.promptGuidelines, [
    "Use read_skill only for files under the configured readable directories.",
  ]);
});

test("uses configured description, prompt metadata, and error subject", async () => {
  await withTempDir(async (directory) => {
    let registered: RestrictedReadTool | undefined;
    const factory = createRestrictedReadExtension({
      roots: directory,
      label: "Read Skill File",
      description: "Read a text file from the configured skills directories.",
      promptSnippet:
        "Read a skill's SKILL.md and references from the configured skills directories.",
      promptGuidelines: ["Use read only for files under the configured skills directories."],
      subject: "Skill file",
      rootSubject: "Skills directory",
    });
    await factory(
      createStubExtensionApi((tool) => {
        registered = tool;
      }),
    );
    assert.ok(registered);
    assert.equal(registered.label, "Read Skill File");
    assert.equal(
      registered.description,
      "Read a text file from the configured skills directories.",
    );
    assert.equal(
      registered.promptSnippet,
      "Read a skill's SKILL.md and references from the configured skills directories.",
    );
    assert.deepEqual(registered.promptGuidelines, [
      "Use read only for files under the configured skills directories.",
    ]);
    await assert.rejects(
      registered.execute(
        "call",
        { path: "missing.md" },
        undefined,
        undefined,
        createStubToolContext(directory),
      ),
      /Skill file is not readable/u,
    );
  });
});
