import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { collectSourceComments, isJustifiedComment } from "./testing/comment-policy";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const commentBaselinePath = join(repositoryRoot, "apps/server/src/testing/comment-baseline.json");

const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/u;

const ALLOWED_MARKDOWN_PATTERNS = [
  /^README\.md$/u,
  /^AGENTS\.md$/u,
  /^config\/.+\.md$/u,
  /^\.agents\/.+\.md$/u,
  /^docs\/[^/]+-protocol\.md$/u,
  /^apps\/server\/src\/modules\/voice\/infrastructure\/vad\/[^/]+\/README\.md$/u,
] as const;

const IGNORED_DIRECTORIES = new Set([".direnv", ".git", ".runtime", "dist", "node_modules"]);

const SHARED_MODEL_OWNERS: Readonly<Record<string, string>> = {
  agent: "apps/server/src/agents",
  conversation: "apps/server/src/application/conversation",
  discord: "apps/server/src/modules/discord",
  llm: "apps/server/src/runtime/pi",
  proactivity: "apps/server/src/modules/proactivity",
  session: "apps/server/src/runtime/pi",
  skills: "apps/server/src/runtime/pi",
  worker: "apps/server/src/application/worker",
};

const SHARED_MODEL_ROOT_FILES = new Set(["access.ts", "access.test.ts"]);

test("keeps the web UI in English", () => {
  const files = [
    join(repositoryRoot, "apps/web/index.html"),
    ...listFiles(join(repositoryRoot, "apps/web/src")),
  ];

  const violations = files.flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, index) =>
        JAPANESE.test(line)
          ? [`${relative(repositoryRoot, file)}:${index + 1}: ${line.trim()}`]
          : [],
      ),
  );

  assert.deepEqual(
    violations,
    [],
    `The web UI is English only. Move Japanese copy to the Discord character's reply.\n${violations.join("\n")}`,
  );
});

test("keeps non-character Discord replies in container messages", () => {
  const files = [
    ...listFiles(join(repositoryRoot, "apps/server/src/discord")),
    ...listFiles(join(repositoryRoot, "apps/server/src/modules/discord")),
    ...listFiles(join(repositoryRoot, "apps/server/src/modules/secrets")),
    ...listFiles(join(repositoryRoot, "apps/server/src/modules/auth-requests")),
  ].filter((file) => file.endsWith(".ts"));

  const violations = files.flatMap((file) => {
    const source = readFileSync(file, "utf8");
    return [...source.matchAll(/reply\(\s*(?:options:\s*)?\{\s*content\s*:/gu)].map(
      (match) =>
        `${relative(repositoryRoot, file)}:${source.slice(0, match.index).split("\n").length}`,
    );
  });

  assert.deepEqual(
    violations,
    [],
    `Interaction replies must use createTextContainerMessage or createEphemeralTextContainerMessage, not content.\n${violations.join("\n")}`,
  );
});

test("requires new comments to justify themselves", () => {
  const baseline = readCommentBaseline();
  const unjustified = collectSourceComments(repositoryRoot).filter(
    (comment) => !isJustifiedComment(comment.text) && !baseline.has(comment.text),
  );

  const violations = unjustified.map(
    (comment) => `${comment.file}:${comment.line}: ${comment.text}`,
  );
  assert.deepEqual(
    violations,
    [],
    [
      "A new comment must state a constraint the code cannot show, starting with one of:",
      "Why:, Security:, External:, Protocol:, Format:, Config:",
      "Delete it if it only restates the code or a test.",
      ...violations,
    ].join("\n"),
  );
});

test("credits Klein as co-author in the rules injected into every coding session", () => {
  const trailer = "Co-authored-by: Klein <klein@ojii3.dev>";
  const file = join(repositoryRoot, "config/skills/coding-task/session-rules.md");
  const violations = readFileSync(file, "utf8").includes(trailer)
    ? []
    : [relative(repositoryRoot, file)];

  assert.deepEqual(
    violations,
    [],
    [
      "The coding backend injects session-rules.md into every coding session's system prompt,",
      "regardless of the target repository. It must keep the exact co-author trailer so commits",
      "created in any coding session credit Klein.",
      ...violations,
    ].join("\n"),
  );
});

test("prevents stray markdown docs in the repository", () => {
  const markdownFiles = listMarkdownFiles(repositoryRoot).map((file) =>
    relative(repositoryRoot, file).split("\\").join("/"),
  );
  const violations = markdownFiles.filter(
    (file) => !ALLOWED_MARKDOWN_PATTERNS.some((pattern) => pattern.test(file)),
  );

  assert.deepEqual(
    violations,
    [],
    [
      "Do not add design docs, specs, plans, or notes as .md files in the repository.",
      "Encode invariants and constraints in types, lint rules, and tests instead.",
      ...violations,
    ].join("\n"),
  );
});

test("gives every module a public index without infrastructure exports", () => {
  const modulesDirectory = join(repositoryRoot, "apps/server/src/modules");
  const moduleDirectories = readdirSync(modulesDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const violations = moduleDirectories.flatMap((name) => {
    const directory = join(modulesDirectory, name);
    const indexPath = join(directory, "index.ts");
    if (!readdirSync(directory).includes("index.ts")) {
      return [`${relative(repositoryRoot, indexPath)}: missing module index.ts`];
    }
    const source = readFileSync(indexPath, "utf8");
    return source.includes("./infrastructure/")
      ? [`${relative(repositoryRoot, indexPath)}: references ./infrastructure/`]
      : [];
  });

  assert.deepEqual(
    violations,
    [],
    [
      "Every module directory must expose an index.ts public surface.",
      "A module index.ts must not import or export anything from ./infrastructure/.",
      ...violations,
    ].join("\n"),
  );
});

test("assigns every shared model context to its owning layer", () => {
  const modelDirectory = join(repositoryRoot, "apps/server/src/shared/model");
  const violations: string[] = [];
  let hasAccess = false;
  for (const entry of readdirSync(modelDirectory, { withFileTypes: true })) {
    const path = join(modelDirectory, entry.name);
    if (!entry.isDirectory()) {
      if (entry.name === "access.ts") hasAccess = true;
      if (!SHARED_MODEL_ROOT_FILES.has(entry.name)) {
        violations.push(
          `${relative(repositoryRoot, path)}: only access.ts and access.test.ts may live directly under shared/model`,
        );
      }
      continue;
    }
    const owner = SHARED_MODEL_OWNERS[entry.name];
    if (owner === undefined) {
      violations.push(
        `${relative(repositoryRoot, path)}: shared model context has no declared owner`,
      );
      continue;
    }
    if (!existsSync(join(repositoryRoot, owner))) {
      violations.push(`${relative(repositoryRoot, path)}: owner ${owner} does not exist`);
    }
  }
  if (!hasAccess) {
    violations.push(
      `${relative(repositoryRoot, join(modelDirectory, "access.ts"))}: missing access.ts`,
    );
  }

  assert.deepEqual(
    violations,
    [],
    [
      "Every shared/model context directory must have an owner layer that exists,",
      "and only access.ts and access.test.ts may live directly under shared/model.",
      ...violations,
    ].join("\n"),
  );
});

function readCommentBaseline(): ReadonlySet<string> {
  const value: unknown = JSON.parse(readFileSync(commentBaselinePath, "utf8"));
  if (!Array.isArray(value)) throw new TypeError("comment-baseline.json must be an array");
  const texts: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string")
      throw new TypeError("comment-baseline.json must contain strings");
    texts.push(entry);
  }
  return new Set(texts);
}

function listFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

function listMarkdownFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return IGNORED_DIRECTORIES.has(entry.name)
        ? []
        : listMarkdownFiles(join(directory, entry.name));
    }
    return entry.name.endsWith(".md") ? [join(directory, entry.name)] : [];
  });
}
