import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { Api, Message, Model } from "@earendil-works/pi-ai";
import {
  buildSessionProjection,
  convertToLlm,
  parseSessionEntries,
  SessionManager,
  type CreateAgentSessionOptions,
  type ExtensionFactory,
  type ExtensionHandler,
  type ToolCallEvent,
  type ToolCallEventResult,
  type SessionEntry,
  type SessionInfo,
} from "@earendil-works/pi-coding-agent";
import type { Logger } from "pino";

import type {
  CodingSessionDetail,
  CodingSessionMessage,
  CodingSessionRun,
  CodingSessionSendInput,
  CodingSessionStartInput,
  CodingSessionStatus,
  CodingSessionSummary,
  CodingSessionWaitInput,
  CodingSessionWaitResult,
} from "../../domain/coding-session";
import type { CodingBackend } from "../../ports/coding-backend";
import { excludedSkillNamesFor } from "@shared/model/skills/skill-availability";
import type {
  CodingAgentSession,
  CodingAgentSessionOptions,
  CodingAgentSessionRunner,
} from "../../ports/coding-agent-session";

type ThinkingLevel = NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;

export interface PiCodingBackendOptions {
  readonly agentDir: string;
  readonly logger: Logger;
  readonly runner: Pick<CodingAgentSessionRunner, "createSession">;
  readonly model: Model<Api>;
  readonly thinkingLevel?: ThinkingLevel;
  readonly sessionDir?: string;
  readonly sessionRulesPath?: string;
  readonly allowedProjectRoots: readonly string[];
  readonly createBashExtension: (project: string) => ExtensionFactory;
}

interface SessionRunOutcome {
  readonly sessionId: string;
  readonly reply?: string;
  readonly error?: string;
}

interface LiveSession {
  readonly sessionId: string;
  readonly session: CodingAgentSession;
  readonly project: string;
  title?: string;
  status: CodingSessionStatus;
  reply?: string;
  error?: string;
  pending: number;
  tail: Promise<void>;
}

const SESSION_TOOL_NAMES = ["read", "bash", "edit", "write", "grep", "find", "ls"] as const;
const PROJECT_SKILL_DIRECTORIES = ["config/skills", ".agents/skills"] as const;
const MAX_MESSAGE_CHARS = 2_000;
const execFileAsync = promisify(execFile);

export function createPiCodingBackend(options: PiCodingBackendOptions): CodingBackend {
  const sessionDir = options.sessionDir ?? resolve(options.agentDir, "sessions", "coding");
  const liveSessions = new Map<string, LiveSession>();
  const restoring = new Map<string, Promise<LiveSession>>();

  let sessionRulesCache: Promise<string | undefined> | undefined;
  const loadSessionRules = (): Promise<string | undefined> =>
    (sessionRulesCache ??= (async (): Promise<string | undefined> => {
      if (!options.sessionRulesPath) return undefined;
      try {
        const rules = (await readFile(options.sessionRulesPath, "utf8")).trim();
        return rules || undefined;
      } catch (error) {
        options.logger.warn(
          {
            err: errorMessage(error),
            event: "coding_session_rules_unavailable",
            path: options.sessionRulesPath,
          },
          "Coding session rules could not be read; sessions start without them",
        );
        return undefined;
      }
    })());

  const readDetail = async (sessionId: string, messages: number): Promise<CodingSessionDetail> => {
    const live = liveSessions.get(sessionId);
    const info = findSessionInfo(await listSessionInfos(), sessionId);
    if (!live && !info) {
      throw new Error(
        `Unknown coding session "${sessionId}". Use coding_session_list to find a session.`,
      );
    }
    const project = live?.project ?? info?.cwd;
    if (project && !(await isAllowedProjectRoot(project, options.allowedProjectRoots))) {
      throw new Error(`Coding session project is outside the allowed roots: ${project}`);
    }
    const sessionFile = live?.session.sessionFile ?? info?.path;
    return {
      session: toSummary(sessionId, live, info),
      messages: sessionFile ? await readMessages(sessionFile, messages) : [],
    };
  };

  const listSessionInfos = (): Promise<SessionInfo[]> => SessionManager.listAll(sessionDir);

  const createSessionOptions = async (input: {
    readonly project: string;
    readonly sessionId: string;
    readonly sessionName?: string;
    readonly sessionFile?: string;
  }): Promise<CodingAgentSessionOptions> => {
    const sessionRules = await loadSessionRules();
    return {
      cwd: input.project,
      model: options.model,
      sessionId: input.sessionId,
      ...(options.thinkingLevel ? { thinkingLevel: options.thinkingLevel } : {}),
      toolNames: SESSION_TOOL_NAMES,
      tools: [],
      sessionDir,
      projectContext: true,
      ...(sessionRules ? { appendSystemPrompt: sessionRules } : {}),
      skillPaths: await resolveCodingProjectSkillPaths(input.project),
      excludedSkillNames: excludedSkillNamesFor({ browser: false, coding: false }, "coding"),
      extensions: [
        options.createBashExtension(input.project),
        createProjectBoundaryExtension(input.project),
      ],
      ...(input.sessionName ? { sessionName: input.sessionName } : {}),
      ...(input.sessionFile ? { sessionFile: input.sessionFile } : {}),
    };
  };

  const logBackgroundFailure = (outcome: SessionRunOutcome): void => {
    if (!outcome.error) return;
    options.logger.warn(
      {
        err: outcome.error,
        event: "coding_session_background_run_failed",
        sessionId: outcome.sessionId,
      },
      "A background coding session run failed",
    );
  };

  const startRun = async (
    live: LiveSession,
    text: string,
    wait: boolean,
    signal: AbortSignal | undefined,
  ): Promise<CodingSessionRun> => {
    const run = enqueue(live, text, wait ? signal : undefined);
    if (!wait) {
      void run.then(logBackgroundFailure);
      return { sessionId: live.sessionId, status: "running" };
    }
    const outcome = await run;
    return {
      sessionId: live.sessionId,
      status: outcome.error ? "failed" : "idle",
      ...(outcome.reply ? { reply: outcome.reply } : {}),
      ...(outcome.error ? { error: outcome.error } : {}),
    };
  };

  return {
    id: "pi",
    label: "Pi",
    capabilities: {
      worktree: false,
    },
    async list(project, _signal) {
      const resolvedProject = project
        ? await resolveCodingProject(project, options.allowedProjectRoots)
        : undefined;
      const infos = await listSessionInfos();
      const candidates = await Promise.all(
        infos.map(async (info) => ({
          info,
          project: await resolveRealPathOrResolve(info.cwd),
          allowed: await isAllowedProjectRoot(info.cwd, options.allowedProjectRoots),
        })),
      );
      return candidates
        .filter((entry) => entry.allowed)
        .filter((entry) => resolvedProject === undefined || entry.project === resolvedProject)
        .map((entry) => entry.info)
        .toSorted((left, right) => right.modified.getTime() - left.modified.getTime())
        .map((info) => toSummary(info.id, liveSessions.get(info.id), info));
    },
    async start(input: CodingSessionStartInput, signal): Promise<CodingSessionRun> {
      const project = await resolveCodingProject(input.project, options.allowedProjectRoots);
      const sessionId = randomUUID();
      const session = await options.runner.createSession(
        await createSessionOptions({
          project,
          sessionId,
          ...(input.title ? { sessionName: input.title } : {}),
        }),
      );
      const live: LiveSession = {
        sessionId,
        session,
        project,
        ...(input.title ? { title: input.title } : {}),
        status: "idle",
        pending: 0,
        tail: Promise.resolve(),
      };
      liveSessions.set(sessionId, live);
      return startRun(live, input.message, input.wait, signal);
    },
    async send(input: CodingSessionSendInput, signal): Promise<CodingSessionRun> {
      const live = await ensureLive(input.sessionId);
      return startRun(live, input.message, input.wait, signal);
    },
    async wait(input: CodingSessionWaitInput, signal): Promise<CodingSessionWaitResult> {
      if (signal?.aborted) throw new Error("The coding session wait was aborted");
      const live = liveSessions.get(input.sessionId);
      if (!live || live.pending === 0) {
        return { ...(await readDetail(input.sessionId, input.messages)), timedOut: false };
      }
      const timedOut = await waitFor(live.tail, input.timeoutMs, signal);
      return { ...(await readDetail(input.sessionId, input.messages)), timedOut };
    },
    async show(sessionId, messages, _signal) {
      return readDetail(sessionId, messages);
    },
  };

  async function ensureLive(sessionId: string): Promise<LiveSession> {
    const live = liveSessions.get(sessionId);
    if (live) return live;
    const pending = restoring.get(sessionId);
    if (pending) return pending;
    const tracked = restore(sessionId).finally(() => {
      restoring.delete(sessionId);
    });
    restoring.set(sessionId, tracked);
    return tracked;
  }

  async function restore(sessionId: string): Promise<LiveSession> {
    const info = findSessionInfo(await listSessionInfos(), sessionId);
    if (!info) {
      throw new Error(
        `Unknown coding session "${sessionId}". Use coding_session_list to find a session.`,
      );
    }
    const project = await resolveCodingProject(info.cwd, options.allowedProjectRoots);
    const title = info.name ?? info.firstMessage;
    const session = await options.runner.createSession(
      await createSessionOptions({ project, sessionId: info.id, sessionFile: info.path }),
    );
    const live: LiveSession = {
      sessionId: info.id,
      session,
      project,
      ...(title ? { title } : {}),
      status: "idle",
      pending: 0,
      tail: Promise.resolve(),
    };
    liveSessions.set(info.id, live);
    return live;
  }
}

function enqueue(
  live: LiveSession,
  text: string,
  signal: AbortSignal | undefined,
): Promise<SessionRunOutcome> {
  live.status = "running";
  live.reply = undefined;
  live.error = undefined;
  live.pending += 1;
  const run = live.tail.then(async (): Promise<SessionRunOutcome> => {
    try {
      const reply = await live.session.prompt(text, signal ? { signal } : {});
      live.reply = reply;
      live.status = "idle";
      return { sessionId: live.sessionId, ...(reply ? { reply } : {}) };
    } catch (error) {
      const message = errorMessage(error);
      live.error = message;
      live.status = "failed";
      return { sessionId: live.sessionId, error: message };
    }
  });
  const settle = (): void => {
    live.pending -= 1;
  };
  live.tail = run.then(settle, settle);
  return run;
}

async function waitFor(
  tail: Promise<void>,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const timeout = new Promise<"timeout">((resolveTimeout) => {
    timer = setTimeout(() => resolveTimeout("timeout"), timeoutMs);
  });
  const aborted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new Error("The coding session wait was aborted"));
    signal?.addEventListener("abort", abort, { once: true });
  });
  try {
    const outcome = await Promise.race([tail.then(() => "done" as const), timeout, aborted]);
    return outcome === "timeout";
  } finally {
    if (timer) clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

function toSummary(
  sessionId: string,
  live: LiveSession | undefined,
  info: SessionInfo | undefined,
): CodingSessionSummary {
  return {
    id: sessionId,
    title: live?.title ?? info?.name ?? info?.firstMessage ?? "",
    status: live?.status ?? "idle",
    ...(info ? { updatedAt: info.modified.toISOString() } : {}),
  };
}

function findSessionInfo(
  infos: readonly SessionInfo[],
  sessionId: string,
): SessionInfo | undefined {
  return infos.find((info) => info.id === sessionId);
}

async function readMessages(
  sessionFilePath: string,
  messages: number,
): Promise<readonly CodingSessionMessage[]> {
  let raw: string;
  try {
    raw = await readFile(sessionFilePath, "utf8");
  } catch {
    return [];
  }
  const entries = parseSessionEntries(raw).filter(
    (entry): entry is SessionEntry => entry.type !== "session",
  );
  return convertToLlm(buildSessionProjection(entries).messages)
    .slice(-messages)
    .flatMap((message) => toSessionMessage(message));
}

function toSessionMessage(message: Message): CodingSessionMessage[] {
  switch (message.role) {
    case "user": {
      const text = contentText(message.content);
      return text ? [{ role: "user", text: truncate(text) }] : [];
    }
    case "assistant": {
      const lines: string[] = [];
      const text = contentText(message.content);
      if (text) lines.push(text);
      for (const block of message.content) {
        if (block.type === "toolCall") lines.push(`[toolCall] ${block.name}`);
      }
      return lines.length > 0 ? [{ role: "assistant", text: truncate(lines.join("\n")) }] : [];
    }
    case "toolResult": {
      const text = contentText(message.content).replaceAll(/\s+/gu, " ").trim();
      const compact = text ? `${message.toolName}: ${text}` : `${message.toolName}: (no output)`;
      return [{ role: "toolResult", text: truncate(compact) }];
    }
    case "system":
      return [];
    default:
      return [];
  }
}

function contentText(content: string | readonly TextBlock[]): string {
  if (typeof content === "string") return content.trim();
  return content
    .flatMap((block) => (block.type === "text" && block.text ? [block.text] : []))
    .join("\n")
    .trim();
}

interface TextBlock {
  readonly type: string;
  readonly text?: string;
}

function truncate(text: string): string {
  return text.length <= MAX_MESSAGE_CHARS
    ? text
    : `${text.slice(0, MAX_MESSAGE_CHARS)}… (truncated)`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function resolveCodingProject(
  project: string | undefined,
  allowedProjectRoots: readonly string[],
): Promise<string> {
  const requested = resolve(project ? expandHome(project) : process.cwd());
  let stats;
  try {
    stats = await stat(requested);
  } catch {
    throw new Error(
      `Coding project path does not exist: ${requested}. Pass an existing git repository path.`,
    );
  }
  if (!stats.isDirectory()) {
    throw new Error(
      `Coding project path is not a directory: ${requested}. Pass a git repository directory.`,
    );
  }
  const gitRoot = await gitToplevel(requested);
  if (gitRoot === undefined) {
    throw new Error(
      `Coding project must be a git repository: ${requested}. Pass a path inside a git repository.`,
    );
  }
  const resolvedRoot = await realpath(gitRoot);
  if (await isHomeOrFilesystemRoot(resolvedRoot)) {
    throw new Error(
      `Coding project must be a repository under an allowed root, not the home directory or filesystem root: ${resolvedRoot}`,
    );
  }
  if (!(await isAllowedProjectRoot(resolvedRoot, allowedProjectRoots))) {
    throw new Error(
      `Coding project path is outside the allowed roots: ${resolvedRoot}. ` +
        `Allowed roots: ${describeAllowedRoots(allowedProjectRoots)}. ` +
        "Pass a git repository under one of them.",
    );
  }
  return resolvedRoot;
}

export interface CodingProjectRootOptions {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly homeDirectory?: string;
}

/**
 * Why: coding sessions run shell commands with the owner's sandbox environment, so
 * only concrete repositories or a repository container such as GHQ_ROOT are
 * allowed, never the home directory or the filesystem root.
 */
export async function resolveCodingProjectRoots(
  options: CodingProjectRootOptions = {},
): Promise<readonly string[]> {
  const environment = options.environment ?? process.env;
  const home = await resolveRealPathOrResolve(options.homeDirectory ?? homedir());
  const roots: string[] = [];
  const addRoot = async (candidate: string): Promise<void> => {
    const trimmed = candidate.trim();
    if (trimmed.length === 0) return;
    const expanded = expandHome(trimmed, options.homeDirectory ?? homedir());
    const resolved = await resolveRealPathOrResolve(resolve(expanded));
    if (resolved === home || parse(resolved).root === resolved) return;
    if (isWithinRoot(home, resolved)) return;
    if (!(await isDirectory(resolved))) return;
    if (!roots.includes(resolved)) roots.push(resolved);
  };
  const ghqRoot = environment.GHQ_ROOT;
  if (ghqRoot !== undefined) await addRoot(ghqRoot);
  // Config: optional explicit repository roots, separated by the platform path delimiter.
  for (const entry of (environment.KLEIN_CODING_PROJECT_ROOTS ?? "").split(delimiter)) {
    await addRoot(entry);
  }
  const gitRoot = await gitToplevel(options.cwd ?? process.cwd());
  if (gitRoot !== undefined) await addRoot(gitRoot);
  return roots;
}

async function gitToplevel(directory: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync("git", [
      "-C",
      directory,
      "rev-parse",
      "--show-toplevel",
    ]);
    const gitRoot = stdout.trim();
    return gitRoot ? resolve(gitRoot) : undefined;
  } catch {
    return undefined;
  }
}

async function isHomeOrFilesystemRoot(path: string): Promise<boolean> {
  const resolved = await resolveRealPathOrResolve(path);
  const home = await resolveRealPathOrResolve(homedir());
  return resolved === home || parse(resolved).root === resolved;
}

function describeAllowedRoots(allowedProjectRoots: readonly string[]): string {
  if (allowedProjectRoots.length === 0) return "(none)";
  return allowedProjectRoots.map((root) => expandHome(root)).join(", ");
}

async function isAllowedProjectRoot(
  project: string,
  allowedProjectRoots: readonly string[],
): Promise<boolean> {
  const resolvedProject = await resolveRealPathOrResolve(project);
  for (const root of allowedProjectRoots) {
    const resolvedRoot = await resolveRealPathOrResolve(expandHome(root));
    if (isWithinRoot(resolvedProject, resolvedRoot)) return true;
  }
  return false;
}

function createProjectBoundaryExtension(project: string): ExtensionFactory {
  const handler: ExtensionHandler<ToolCallEvent, ToolCallEventResult> = async (event, ctx) => {
    const inputPath = toolPathInput(event);
    if (inputPath === undefined) return undefined;
    if (await isPathWithinProject(project, inputPath, ctx.cwd)) return undefined;
    return {
      block: true,
      reason: `Path is outside the coding session project root (${project}). Use a path inside the project.`,
    };
  };
  return (pi) => {
    pi.on("tool_call", handler);
  };
}

function toolPathInput(event: ToolCallEvent): string | undefined {
  if (event.toolName !== "read" && event.toolName !== "edit" && event.toolName !== "write") {
    if (event.toolName !== "grep" && event.toolName !== "find" && event.toolName !== "ls") {
      return undefined;
    }
  }
  if (!("path" in event.input)) return undefined;
  const path = event.input.path;
  return typeof path === "string" ? path : undefined;
}

async function isPathWithinProject(
  project: string,
  inputPath: string,
  cwd: string,
): Promise<boolean> {
  const projectRoot = await resolveRealPathOrResolve(project);
  let candidate: string;
  try {
    candidate = resolve(normalizePiPath(cwd), normalizePiPath(inputPath));
  } catch {
    return false;
  }
  const resolvedCandidate = await resolveExistingOrParentRealPath(candidate);
  return isWithinRoot(resolvedCandidate, projectRoot);
}

async function resolveExistingOrParentRealPath(path: string): Promise<string> {
  const resolved = resolve(path);
  try {
    return await realpath(resolved);
  } catch {
    let current = dirname(resolved);
    while (true) {
      try {
        const realParent = await realpath(current);
        return resolve(realParent, relative(current, resolved));
      } catch {
        const parent = dirname(current);
        if (parent === current) return resolved;
        current = parent;
      }
    }
  }
}

async function resolveRealPathOrResolve(path: string): Promise<string> {
  const resolved = resolve(path);
  try {
    return await realpath(resolved);
  } catch {
    return resolved;
  }
}

function isWithinRoot(path: string, root: string): boolean {
  const relativePath = relative(root, resolve(path));
  return (
    relativePath === "" ||
    (!relativePath.startsWith(`..${sep}`) && relativePath !== ".." && !isAbsolute(relativePath))
  );
}

export async function resolveCodingProjectSkillPaths(
  projectRoot: string,
): Promise<readonly string[]> {
  const candidates = PROJECT_SKILL_DIRECTORIES.map((directory) => resolve(projectRoot, directory));
  const existing = await Promise.all(
    candidates.map(async (directory) => ((await isDirectory(directory)) ? directory : undefined)),
  );
  return existing.filter((directory) => directory !== undefined);
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function expandHome(path: string, home = homedir()): string {
  if (path === "~") return home;
  if (path.startsWith("~/")) return resolve(home, path.slice(2));
  return path;
}

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

/**
 * External: Mirrors normalizePath/resolveToCwd in
 * @earendil-works/pi-coding-agent/dist/utils/paths.js and
 * core/tools/path-utils.js so the boundary check sees the same path the file
 * tools will open (`@` prefix, `~`, file: URLs, Unicode spaces).
 */
function normalizePiPath(inputPath: string, home = homedir()): string {
  let normalized = inputPath.replaceAll(UNICODE_SPACES, " ");
  if (normalized.startsWith("@")) normalized = normalized.slice(1);
  if (process.platform === "win32") normalized = normalizeWindowsShellPath(normalized);
  if (normalized === "~") return home;
  if (
    normalized.startsWith("~/") ||
    (process.platform === "win32" && normalized.startsWith("~\\"))
  ) {
    return resolve(home, normalized.slice(2));
  }
  if (normalized.startsWith("file://")) return fileURLToPath(normalized);
  return normalized;
}

function normalizeWindowsShellPath(filePath: string): string {
  if (!filePath.startsWith("/") || filePath.startsWith("//") || filePath.includes("\\")) {
    return filePath;
  }
  const match = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/iu.exec(filePath);
  const drive = match?.[1];
  if (drive === undefined) return filePath;
  const suffix = match?.[2]?.replaceAll("/", "\\");
  return `${drive.toUpperCase()}:\\${suffix ?? ""}`;
}
