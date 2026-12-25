import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join, resolve as resolvePath } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  SessionManager,
  type CreateAgentSessionOptions,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import pino from "pino";

import { resolveConfiguredModel } from "@runtime/pi/pi-model-runtime";
import { createStubExtensionContext, loadTestExtension } from "@runtime/pi/pi-test-helpers";
import { isRecord } from "@shared/kernel/type-guards";
import type {
  PiSession,
  PiSessionOptions,
  PiStandaloneSessionRunner,
} from "@runtime/pi/pi-standalone-session-runner";
import { createTempDir } from "../../../../testing/temp-dir";
import {
  createPiCodingBackend,
  resolveCodingProject,
  resolveCodingProjectRoots,
  resolveCodingProjectSkillPaths,
} from "./pi-coding-backend";

type ThinkingLevel = NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;

interface FakePrompt {
  readonly text: string;
  readonly manager: SessionManager;
}

type FakeResponder = (prompt: FakePrompt) => Promise<string | undefined> | string | undefined;
const noopExtension: ExtensionFactory = () => undefined;

function createFakeRunner(respond: FakeResponder) {
  const created: PiSessionOptions[] = [];
  const sessions: PiSession[] = [];
  const runner: Pick<PiStandaloneSessionRunner, "createSession"> = {
    async createSession(options: PiSessionOptions): Promise<PiSession> {
      created.push(options);
      const manager = options.sessionFile
        ? SessionManager.open(options.sessionFile, options.sessionDir, options.cwd)
        : SessionManager.create(options.cwd, options.sessionDir, { id: options.sessionId });
      if (options.sessionName) manager.appendSessionInfo(options.sessionName);
      const session: PiSession = {
        sessionFile: manager.getSessionFile(),
        async prompt(text) {
          manager.appendMessage({ role: "user", content: text, timestamp: Date.now() });
          const reply = await respond({ text, manager });
          if (reply !== undefined) manager.appendMessage(assistantMessage(reply));
          return reply;
        },
        dispose() {},
      };
      sessions.push(session);
      return session;
    },
  };
  return { runner, created, sessions };
}

function assistantMessage(text: string): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    api: "test",
    provider: "test",
    model: "test",
    usage: usage(),
    stopReason: "stop",
    timestamp: Date.now(),
  };
}

function usage(): AssistantMessage["usage"] {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function createModel() {
  return resolveConfiguredModel("opencode-go", "deepseek-v4.1-flash");
}

function createBackend(
  runner: Pick<PiStandaloneSessionRunner, "createSession">,
  sessionDir: string,
  thinkingLevel?: ThinkingLevel,
  sessionRulesPath?: string,
  allowedProjectRoots: readonly string[] = [resolvePath(sessionDir, "..")],
) {
  return createPiCodingBackend({
    agentDir: join(sessionDir, ".."),
    logger: pino({ level: "silent" }),
    runner,
    model: createModel(),
    sessionDir,
    allowedProjectRoots,
    createBashExtension: () => noopExtension,
    ...(thinkingLevel ? { thinkingLevel } : {}),
    ...(sessionRulesPath ? { sessionRulesPath } : {}),
  });
}

async function createProjectDirectories(root: string): Promise<{ a: string; b: string }> {
  const a = join(root, "project-a");
  const b = join(root, "project-b");
  await mkdir(a, { recursive: true });
  await mkdir(b, { recursive: true });
  await promisify(execFile)("git", ["init", "-q", a]);
  await promisify(execFile)("git", ["init", "-q", b]);
  return { a, b };
}

test("describes the backend with no optional capabilities", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const backend = createBackend(createFakeRunner(() => "ok").runner, join(temp.path, "sessions"));

  assert.equal(backend.id, "pi");
  assert.equal(backend.label, "Pi");
  assert.deepEqual(backend.capabilities, {
    worktree: false,
  });
});

test("starts a session and waits for its reply", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const { runner, created } = createFakeRunner(() => "Fixed the parser.");
  const sessionDir = join(temp.path, "sessions");
  const backend = createBackend(runner, sessionDir);

  const run = await backend.start({
    project,
    message: "Fix the parser.",
    title: "Fix the parser",
    wait: true,
  });

  assert.equal(run.status, "idle");
  assert.equal(run.reply, "Fixed the parser.");
  assert.deepEqual(
    {
      cwd: created[0]?.cwd,
      sessionName: created[0]?.sessionName,
      projectContext: created[0]?.projectContext,
      sessionFile: created[0]?.sessionFile,
      toolNames: created[0]?.toolNames,
    },
    {
      cwd: project,
      sessionName: "Fix the parser",
      projectContext: true,
      sessionFile: undefined,
      toolNames: ["read", "bash", "edit", "write", "grep", "find", "ls"],
    },
  );

  const detail = await backend.show(run.sessionId, 10);
  assert.equal(detail.session.title, "Fix the parser");
  assert.equal(detail.session.status, "idle");
  assert.deepEqual(detail.messages, [
    { role: "user", text: "Fix the parser." },
    { role: "assistant", text: "Fixed the parser." },
  ]);
});

test("injects the coding session rules into the session system prompt", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const sessionRulesPath = join(temp.path, "session-rules.md");
  const rules = [
    "# Coding Session Rules",
    "",
    '- **Git & PR hygiene**: `git commit -m "..." -m "Co-authored-by: Klein <klein@ojii3.dev>"`.',
  ].join("\n");
  await writeFile(sessionRulesPath, `${rules}\n`, "utf8");
  const { runner, created } = createFakeRunner(() => "ok");
  const backend = createBackend(runner, join(temp.path, "sessions"), undefined, sessionRulesPath);

  const run = await backend.start({ project, message: "Fix the parser.", wait: true });

  assert.equal(run.status, "idle");
  assert.equal(created[0]?.appendSystemPrompt, rules);
  const detail = await backend.show(run.sessionId, 10);
  assert.deepEqual(
    detail.messages.filter((message) => message.role === "user"),
    [{ role: "user", text: "Fix the parser." }],
  );
});

test("starts without appended rules when the rules file cannot be read", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const { runner, created } = createFakeRunner(() => "ok");
  const backend = createBackend(
    runner,
    join(temp.path, "sessions"),
    undefined,
    join(temp.path, "missing-session-rules.md"),
  );

  const run = await backend.start({ project, message: "Fix the parser.", wait: true });

  assert.equal(run.status, "idle");
  assert.equal(created[0]?.appendSystemPrompt, undefined);
});

test("returns while the run is still going when wait is false", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const deferred = createDeferred<string | undefined>();
  const backend = createBackend(
    createFakeRunner(() => deferred.promise).runner,
    join(temp.path, "sessions"),
  );

  const run = await backend.start({ project, message: "Long task.", wait: false });
  assert.equal(run.status, "running");

  const shown = await backend.show(run.sessionId, 10);
  assert.equal(shown.session.status, "running");

  deferred.resolve("Done.");
  const waited = await backend.wait({ sessionId: run.sessionId, messages: 10, timeoutMs: 1_000 });
  assert.equal(waited.timedOut, false);
  assert.equal(waited.session.status, "idle");
  assert.equal(waited.messages.at(-1)?.text, "Done.");
});

test("returns timedOut with the current session when the wait expires", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const deferred = createDeferred<string | undefined>();
  const backend = createBackend(
    createFakeRunner(() => deferred.promise).runner,
    join(temp.path, "sessions"),
  );

  const run = await backend.start({ project, message: "Keep working.", wait: false });
  const started = await backend.wait({
    sessionId: run.sessionId,
    messages: 10,
    timeoutMs: 10,
  });

  assert.equal(started.timedOut, true);
  assert.equal(started.session.status, "running");

  deferred.resolve("Finished.");
  const finished = await backend.wait({
    sessionId: run.sessionId,
    messages: 10,
    timeoutMs: 1_000,
  });
  assert.equal(finished.timedOut, false);
  assert.equal(finished.session.status, "idle");
});

test("sends a follow-up to a session restored from its file", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const sessionDir = join(temp.path, "sessions");
  const first = createFakeRunner(() => "First reply.");
  const firstBackend = createBackend(first.runner, sessionDir);
  const started = await firstBackend.start({
    project,
    message: "Start the work.",
    wait: true,
  });
  const sessionFile = first.sessions[0]?.sessionFile;
  assert.ok(sessionFile);

  const second = createFakeRunner(() => "Second reply.");
  const secondBackend = createBackend(second.runner, sessionDir);
  const run = await secondBackend.send({
    sessionId: started.sessionId,
    message: "Continue the work.",
    wait: true,
  });

  assert.equal(run.status, "idle");
  assert.equal(run.reply, "Second reply.");
  assert.equal(second.created[0]?.sessionFile, sessionFile);
  assert.equal(second.created[0]?.cwd, project);

  const detail = await secondBackend.show(started.sessionId, 10);
  assert.deepEqual(detail.messages, [
    { role: "user", text: "Start the work." },
    { role: "assistant", text: "First reply." },
    { role: "user", text: "Continue the work." },
    { role: "assistant", text: "Second reply." },
  ]);
});

test("restores a persisted session once for concurrent sends", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const sessionDir = join(temp.path, "sessions");
  const first = createFakeRunner(() => "First reply.");
  const firstBackend = createBackend(first.runner, sessionDir);
  const started = await firstBackend.start({
    project,
    message: "Start the work.",
    wait: true,
  });

  const second = createFakeRunner(() => "Follow-up.");
  const gate = createDeferred<void>();
  const runner: Pick<PiStandaloneSessionRunner, "createSession"> = {
    async createSession(options) {
      await gate.promise;
      return second.runner.createSession(options);
    },
  };
  const backend = createBackend(runner, sessionDir);

  const firstSend = backend.send({
    sessionId: started.sessionId,
    message: "First follow-up.",
    wait: true,
  });
  const secondSend = backend.send({
    sessionId: started.sessionId,
    message: "Second follow-up.",
    wait: true,
  });
  gate.resolve();
  const [firstRun, secondRun] = await Promise.all([firstSend, secondSend]);

  assert.equal(second.created.length, 1);
  assert.equal(firstRun.status, "idle");
  assert.equal(secondRun.status, "idle");
  const detail = await backend.show(started.sessionId, 10);
  assert.deepEqual(
    detail.messages.map((message) => message.text),
    [
      "Start the work.",
      "First reply.",
      "First follow-up.",
      "Follow-up.",
      "Second follow-up.",
      "Follow-up.",
    ],
  );
});

test("shows assistant text, tool calls, and compact tool results", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const { runner } = createFakeRunner(({ manager }) => {
    manager.appendMessage({
      role: "assistant",
      content: [
        { type: "text", text: "Running the tests." },
        { type: "toolCall", id: "call-1", name: "bash", arguments: { command: "bun test" } },
      ],
      api: "test",
      provider: "test",
      model: "test",
      usage: usage(),
      stopReason: "toolUse",
      timestamp: Date.now(),
    });
    manager.appendMessage({
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "bash",
      content: [{ type: "text", text: "991 pass\n0 fail" }],
      isError: false,
      timestamp: Date.now(),
    });
    return undefined;
  });
  const backend = createBackend(runner, join(temp.path, "sessions"));

  const run = await backend.start({ project, message: "Run the tests.", wait: true });
  const detail = await backend.show(run.sessionId, 10);

  assert.deepEqual(detail.messages, [
    { role: "user", text: "Run the tests." },
    { role: "assistant", text: "Running the tests.\n[toolCall] bash" },
    { role: "toolResult", text: "bash: 991 pass 0 fail" },
  ]);
});

test("lists sessions with and without a project filter", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a, b } = await createProjectDirectories(temp.path);
  const backend = createBackend(
    createFakeRunner(() => "Done.").runner,
    join(temp.path, "sessions"),
  );

  const first = await backend.start({ project: a, message: "Work in A.", wait: true });
  const second = await backend.start({ project: b, message: "Work in B.", wait: true });

  const all = await backend.list(undefined);
  assert.deepEqual(
    all.map((session) => session.id).toSorted(),
    [first.sessionId, second.sessionId].toSorted(),
  );

  const filtered = await backend.list(a);
  assert.deepEqual(
    filtered.map((session) => session.id),
    [first.sessionId],
  );
});

test("reports a failed run and keeps the session visible", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const backend = createBackend(
    createFakeRunner(() => {
      throw new Error("Provider rejected the request");
    }).runner,
    join(temp.path, "sessions"),
  );

  const run = await backend.start({ project, message: "Fail please.", wait: true });
  assert.equal(run.status, "failed");
  assert.equal(run.error, "Provider rejected the request");

  const detail = await backend.show(run.sessionId, 10);
  assert.equal(detail.session.status, "failed");
  assert.deepEqual(detail.messages, [{ role: "user", text: "Fail please." }]);
});

test("rejects an unknown session id", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const backend = createBackend(
    createFakeRunner(() => "Done.").runner,
    join(temp.path, "sessions"),
  );

  await assert.rejects(backend.show("missing", 10), /Unknown coding session "missing"/);
  await assert.rejects(
    backend.send({ sessionId: "missing", message: "Continue.", wait: true }),
    /Unknown coding session "missing"/,
  );
  await assert.rejects(
    backend.wait({ sessionId: "missing", messages: 10, timeoutMs: 10 }),
    /Unknown coding session "missing"/,
  );
});

test("resolves only the project skill directories that exist", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const project = join(temp.path, "project");
  await mkdir(join(project, "config", "skills"), { recursive: true });
  await mkdir(join(project, "config", "klein", "skills"), { recursive: true });
  await mkdir(join(project, ".agents", "skills"), { recursive: true });

  assert.deepEqual(await resolveCodingProjectSkillPaths(project), [
    resolvePath(project, "config", "skills"),
    resolvePath(project, ".agents", "skills"),
  ]);
  assert.deepEqual(await resolveCodingProjectSkillPaths(join(temp.path, "missing")), []);
});

test("advertises the project's skills to new and restored sessions", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const { a: project } = await createProjectDirectories(temp.path);
  const existingSkillDirectories = ["config/skills", ".agents/skills"];
  for (const directory of [...existingSkillDirectories, "config/klein/skills"]) {
    await mkdir(join(project, directory), { recursive: true });
  }
  const sessionDir = join(temp.path, "sessions");
  const first = createFakeRunner(() => "Started.");
  const started = await createBackend(first.runner, sessionDir).start({
    project,
    message: "Start the work.",
    wait: true,
  });

  const second = createFakeRunner(() => "Continued.");
  await createBackend(second.runner, sessionDir).send({
    sessionId: started.sessionId,
    message: "Continue the work.",
    wait: true,
  });

  assert.equal(first.created.length, 1);
  assert.equal(second.created.length, 1);
  for (const created of [...first.created, ...second.created]) {
    assert.deepEqual(
      created.skillPaths,
      existingSkillDirectories.map((d) => resolvePath(project, d)),
    );
    assert.deepEqual([...(created.excludedSkillNames ?? [])].toSorted(), [
      "browser-use",
      "capability-guide",
      "coding-task",
      "curiosity",
      "discord-conversation",
      "honkai-character-dialogue",
      "location",
      "self-improvement",
      "writing",
    ]);
  }
});

test("resolves a project path to its git root", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  const repository = join(temp.path, "repository");
  const nested = join(repository, "apps", "server");
  await mkdir(nested, { recursive: true });
  await promisify(execFile)("git", ["init", "-q", repository]);

  assert.equal(await resolveCodingProject(nested, [temp.path]), repository);
  assert.equal(await resolveCodingProject(repository, [temp.path]), repository);
});

test("rejects a project path that is not a directory", async () => {
  await using temp = await createTempDir("klein-pi-coding-");
  await assert.rejects(
    resolveCodingProject(join(temp.path, "missing"), [temp.path]),
    /Coding project path does not exist/,
  );
});

test("rejects a project that is not a git repository", async () => {
  await using temp = await createTempDir("klein-pi-coding-plain-");
  const plain = join(temp.path, "plain");
  await mkdir(plain, { recursive: true });

  await assert.rejects(
    resolveCodingProject(plain, [temp.path]),
    /Coding project must be a git repository/u,
  );
});

test("derives allowed roots from GHQ_ROOT, explicit roots, and a git cwd", async () => {
  await using temp = await createTempDir("klein-pi-coding-roots-");
  const ghq = join(temp.path, "ghq");
  const explicit = join(temp.path, "explicit");
  const repository = join(temp.path, "repository");
  await mkdir(ghq, { recursive: true });
  await mkdir(explicit, { recursive: true });
  await mkdir(repository, { recursive: true });
  await promisify(execFile)("git", ["init", "-q", repository]);

  const roots = await resolveCodingProjectRoots({
    environment: { GHQ_ROOT: ghq, KLEIN_CODING_PROJECT_ROOTS: explicit },
    cwd: repository,
    homeDirectory: join(temp.path, "home"),
  });

  assert.deepEqual(
    await Promise.all(roots.map((root) => realpath(root))),
    await Promise.all([ghq, explicit, repository].map((root) => realpath(root))),
  );
});

test("never allows the home directory, its ancestors, or the filesystem root as a project root", async () => {
  await using temp = await createTempDir("klein-pi-coding-roots-unsafe-");
  const home = join(temp.path, "home");
  await mkdir(home, { recursive: true });

  const roots = await resolveCodingProjectRoots({
    environment: {
      GHQ_ROOT: home,
      KLEIN_CODING_PROJECT_ROOTS: ["/", temp.path].join(":"),
    },
    cwd: home,
    homeDirectory: home,
  });

  assert.deepEqual(roots, []);
});

test("rejects a project outside the allowed roots", async () => {
  await using temp = await createTempDir("klein-pi-coding-roots-");
  const allowed = join(temp.path, "allowed");
  const outside = join(temp.path, "outside");
  await mkdir(allowed, { recursive: true });
  await mkdir(outside, { recursive: true });
  await promisify(execFile)("git", ["init", "-q", outside]);

  await assert.rejects(
    resolveCodingProject(outside, [allowed]),
    /Coding project path is outside the allowed roots/u,
  );

  const { runner } = createFakeRunner(() => "ok");
  const backend = createBackend(runner, join(temp.path, "sessions"), undefined, undefined, [
    allowed,
  ]);
  await assert.rejects(
    backend.start({ project: outside, message: "Escape.", wait: true }),
    /Coding project path is outside the allowed roots/u,
  );
  assert.deepEqual(await backend.list(undefined), []);
});

test("applies the configured bash sandbox extension to coding sessions", async () => {
  await using temp = await createTempDir("klein-pi-coding-sandbox-");
  const { a: project } = await createProjectDirectories(temp.path);
  const { runner, created } = createFakeRunner(() => "ok");
  const extension = noopExtension;
  const backend = createPiCodingBackend({
    agentDir: temp.path,
    logger: pino({ level: "silent" }),
    runner,
    model: createModel(),
    sessionDir: join(temp.path, "sessions"),
    allowedProjectRoots: [temp.path],
    createBashExtension: () => extension,
  });

  await backend.start({ project, message: "Run tests.", wait: true });

  assert.equal(created[0]?.extensions?.[0], extension);
  assert.equal(created[0]?.extensions?.length, 2);
  assert.ok(created[0]?.toolNames.includes("bash"));
});

test("blocks built-in file tools from escaping the coding project", async () => {
  await using temp = await createTempDir("klein-pi-coding-boundary-");
  const { a: project } = await createProjectDirectories(temp.path);
  const outside = join(temp.path, "outside.txt");
  await writeFile(outside, "outside", "utf8");
  await writeFile(join(project, "inside.txt"), "inside", "utf8");
  await writeFile(join(project, "inside file.txt"), "inside with space", "utf8");
  const { runner, created } = createFakeRunner(() => "ok");
  const backend = createBackend(runner, join(temp.path, "sessions"));

  await backend.start({ project, message: "Read files.", wait: true });

  const boundary = created[0]?.extensions?.[1];
  assert.ok(boundary);
  const loaded = await loadTestExtension(boundary);
  const handler = loaded.handlers.get("tool_call")?.[0];
  assert.ok(handler);
  const context = createStubExtensionContext({ cwd: project });

  const blocked = await handler(
    {
      type: "tool_call",
      toolCallId: "call-1",
      toolName: "read",
      input: { path: outside },
    },
    context,
  );
  assert.ok(isRecord(blocked) && blocked.block === true);

  const traversal = await handler(
    {
      type: "tool_call",
      toolCallId: "call-2",
      toolName: "write",
      input: { path: "../outside.txt", content: "changed" },
    },
    context,
  );
  assert.ok(isRecord(traversal) && traversal.block === true);

  const blockedPaths = [
    outside,
    "~/outside.txt",
    "@../outside.txt",
    `@${outside}`,
    pathToFileURL(outside).href,
    "@../outside\u00A0.txt",
    "../outside\u00A0.txt",
  ];
  for (const [index, path] of blockedPaths.entries()) {
    const result = await handler(
      {
        type: "tool_call",
        toolCallId: `blocked-${index}`,
        toolName: "read",
        input: { path },
      },
      context,
    );
    assert.ok(isRecord(result) && result.block === true, `expected ${path} to be blocked`);
  }

  const allowed = await handler(
    {
      type: "tool_call",
      toolCallId: "call-3",
      toolName: "read",
      input: { path: "inside.txt" },
    },
    context,
  );
  assert.equal(allowed, undefined);

  for (const [index, path] of [
    "@inside.txt",
    pathToFileURL(join(project, "inside.txt")).href,
    "inside\u00A0file.txt",
  ].entries()) {
    const result = await handler(
      {
        type: "tool_call",
        toolCallId: `allowed-${index}`,
        toolName: "read",
        input: { path },
      },
      context,
    );
    assert.equal(result, undefined, `expected ${path} to be allowed`);
  }
});

function createDeferred<T>() {
  let resolvePromise!: (value: T) => void;
  let rejectPromise!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}
