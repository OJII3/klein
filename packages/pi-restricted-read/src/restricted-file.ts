import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

export const MAX_RESTRICTED_FILE_BYTES = 256 * 1024;

export type RestrictedFileErrorReason =
  "unavailable" | "unsafe" | "missing" | "not-file" | "too-large" | "binary";

export class RestrictedFileError extends Error {
  constructor(
    readonly reason: RestrictedFileErrorReason,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "RestrictedFileError";
  }
}

export interface RestrictedFileRead {
  readonly path: string;
  readonly content: string;
  readonly totalLines: number;
}

export interface RestrictedFileReadOptions {
  readonly cwd?: string;
  /** Format: Subject used in error messages, for example "Skill file". Defaults to "File". */
  readonly subject?: string;
  /** Format: Root subject in the unavailable error. Defaults to "Read root". */
  readonly rootSubject?: string;
  /** Why: Pi tool input may carry a leading @; direct callers keep exact path semantics. */
  readonly stripAtPrefix?: boolean;
}

function inputPath(input: string, options: RestrictedFileReadOptions): string {
  return options.stripAtPrefix === true && input.startsWith("@") ? input.slice(1) : input;
}

function subjectOf(options: RestrictedFileReadOptions): string {
  return options.subject ?? "File";
}

function notReadableMessage(options: RestrictedFileReadOptions, input: string): string {
  return `${subjectOf(options)} is not readable: ${input}`;
}

export async function readRestrictedFile(
  roots: string | readonly string[],
  input: string,
  options: RestrictedFileReadOptions = {},
): Promise<RestrictedFileRead> {
  const target = await resolveRestrictedPath(roots, input, options);

  let fileStat;
  try {
    fileStat = await stat(target);
  } catch (error) {
    throw new RestrictedFileError("missing", notReadableMessage(options, input), { cause: error });
  }
  if (!fileStat.isFile()) {
    throw new RestrictedFileError(
      "not-file",
      `Not a ${subjectOf(options).toLowerCase()}: ${input}`,
    );
  }
  if (fileStat.size > MAX_RESTRICTED_FILE_BYTES) {
    throw new RestrictedFileError(
      "too-large",
      `${subjectOf(options)} is too large to read: ${input}`,
    );
  }

  const buffer = await readFile(target);
  if (buffer.includes(0)) {
    throw new RestrictedFileError("binary", `${subjectOf(options)} is not text: ${input}`);
  }
  const content = buffer.toString("utf8");

  return { path: target, content, totalLines: content.split("\n").length };
}

/**
 * Security: Resolve every root and target through realpath before checking containment so a
 * symlink inside a root cannot escape it.
 */
export async function resolveRestrictedPath(
  roots: string | readonly string[],
  input: string,
  options: string | RestrictedFileReadOptions = {},
): Promise<string> {
  const readOptions = typeof options === "string" ? { cwd: options } : options;
  const cwd = readOptions.cwd ?? process.cwd();
  const rootList = typeof roots === "string" ? [roots] : roots;
  const realRoots: string[] = [];
  for (const root of rootList) {
    try {
      realRoots.push(await realpath(resolve(cwd, root)));
    } catch {
      continue;
    }
  }
  if (realRoots.length === 0) {
    throw new RestrictedFileError(
      "unavailable",
      `${readOptions.rootSubject ?? "Read root"} is not available: ${rootList.join(", ")}`,
    );
  }

  const normalizedInput = inputPath(input, readOptions);

  if (isAbsolute(normalizedInput)) {
    let target: string;
    try {
      target = await realpath(resolve(cwd, normalizedInput));
    } catch {
      throw new RestrictedFileError("missing", notReadableMessage(readOptions, input));
    }
    if (realRoots.some((realRoot) => isWithinRoot(realRoot, target))) return target;
    throw new RestrictedFileError("unsafe", notReadableMessage(readOptions, input));
  }

  let escapedRoot = false;
  for (const realRoot of realRoots) {
    let target: string;
    try {
      target = await realpath(resolve(realRoot, normalizedInput));
    } catch {
      continue;
    }
    if (isWithinRoot(realRoot, target)) return target;
    escapedRoot = true;
  }

  const cwdTarget = await realpath(resolve(cwd, normalizedInput)).catch(() => undefined);
  if (cwdTarget) {
    if (realRoots.some((realRoot) => isWithinRoot(realRoot, cwdTarget))) return cwdTarget;
    escapedRoot = true;
  }

  throw new RestrictedFileError(
    escapedRoot ? "unsafe" : "missing",
    notReadableMessage(readOptions, input),
  );
}

function isWithinRoot(realRoot: string, target: string): boolean {
  const relativePath = relative(realRoot, target);
  return !(
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  );
}
