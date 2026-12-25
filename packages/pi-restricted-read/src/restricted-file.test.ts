import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  MAX_RESTRICTED_FILE_BYTES,
  RestrictedFileError,
  readRestrictedFile,
  resolveRestrictedPath,
} from "./index";

async function withTempDir(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "klein-restricted-file-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function isRestrictedFileError(reason: RestrictedFileError["reason"]) {
  return (error: unknown): boolean =>
    error instanceof RestrictedFileError && error.reason === reason;
}

test("resolves relative paths from the injected cwd and strips a leading @ only when asked", async () => {
  await withTempDir(async (directory) => {
    const root = join(directory, "skills");
    const file = join(root, "demo", "SKILL.md");
    await mkdir(join(root, "demo"), { recursive: true });
    await writeFile(file, "skill", "utf8");
    const expected = await realpath(file);

    assert.equal(await resolveRestrictedPath(root, "skills/demo/SKILL.md", directory), expected);
    assert.equal(await resolveRestrictedPath("skills", "demo/SKILL.md", directory), expected);
    await assert.rejects(
      resolveRestrictedPath("skills", "@demo/SKILL.md", directory),
      isRestrictedFileError("missing"),
    );
    assert.equal(
      await resolveRestrictedPath("skills", "@demo/SKILL.md", {
        cwd: directory,
        stripAtPrefix: true,
      }),
      expected,
    );
  });
});

test("rejects a symlink that points outside the root as unsafe", async () => {
  await withTempDir(async (directory) => {
    const root = join(directory, "root");
    const outsideFile = join(directory, "outside.md");
    await mkdir(root, { recursive: true });
    await writeFile(outsideFile, "secret", "utf8");
    await symlink(outsideFile, join(root, "escape.md"));

    await assert.rejects(
      resolveRestrictedPath(root, "escape.md", directory),
      isRestrictedFileError("unsafe"),
    );
  });
});

test("enforces the 256KB file size cap", async () => {
  await withTempDir(async (directory) => {
    const file = join(directory, "data.md");
    await writeFile(file, "a".repeat(MAX_RESTRICTED_FILE_BYTES + 1), "utf8");
    await assert.rejects(
      readRestrictedFile(directory, "data.md", { cwd: directory }),
      isRestrictedFileError("too-large"),
    );
  });
});

test("rejects binary content as binary", async () => {
  await withTempDir(async (directory) => {
    await writeFile(join(directory, "binary.bin"), Buffer.from([0, 1, 2]));
    await assert.rejects(
      readRestrictedFile(directory, "binary.bin", { cwd: directory }),
      isRestrictedFileError("binary"),
    );
  });
});

test("reports an unavailable root", async () => {
  await withTempDir(async (directory) => {
    await assert.rejects(
      resolveRestrictedPath(join(directory, "missing"), "file.md", directory),
      isRestrictedFileError("unavailable"),
    );
  });
});

test("reads a file with the @ prefix when stripAtPrefix is enabled", async () => {
  await withTempDir(async (directory) => {
    const file = join(directory, "notes.md");
    await writeFile(file, "one\ntwo", "utf8");
    await assert.rejects(
      readRestrictedFile(directory, "@notes.md", { cwd: directory }),
      isRestrictedFileError("missing"),
    );
    const result = await readRestrictedFile(directory, "@notes.md", {
      cwd: directory,
      stripAtPrefix: true,
    });
    assert.equal(result.path, await realpath(file));
    assert.equal(result.content, "one\ntwo");
    assert.equal(result.totalLines, 2);
  });
});

test("uses the configured subject and root subject in error messages", async () => {
  await withTempDir(async (directory) => {
    const missingRoot = join(directory, "missing");
    await assert.rejects(
      resolveRestrictedPath(missingRoot, "file.md", {
        cwd: directory,
        subject: "Skill file",
        rootSubject: "Skills directory",
      }),
      (error: unknown) =>
        error instanceof RestrictedFileError &&
        error.message === `Skills directory is not available: ${missingRoot}`,
    );
    await writeFile(join(directory, "binary.bin"), Buffer.from([0, 1, 2]));
    await assert.rejects(
      readRestrictedFile(directory, "binary.bin", { cwd: directory, subject: "Skill file" }),
      (error: unknown) =>
        error instanceof RestrictedFileError &&
        error.message === "Skill file is not text: binary.bin",
    );
    await mkdir(join(directory, "nested"));
    await assert.rejects(
      readRestrictedFile(directory, "nested", { cwd: directory, subject: "Skill file" }),
      (error: unknown) =>
        error instanceof RestrictedFileError && error.message === "Not a skill file: nested",
    );
  });
});
