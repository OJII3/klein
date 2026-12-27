import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";

import type { ToolUsageScope, ViewerSessionAgentRole } from "@klein/webui-api";
import { isFileNotFound } from "@shared/kernel/type-guards";

export interface PiSessionDirectory {
  readonly agentRole: ViewerSessionAgentRole;
  readonly sessionKey: string;
  readonly directory: string;
}

const TOOL_USAGE_SESSION_SCOPES = ["conversation", "worker", "coding", "standalone"] as const;

export function resolveToolUsageDirectories(
  agentDirectory: string,
  scope: ToolUsageScope,
): string[] {
  const scopes: readonly (typeof TOOL_USAGE_SESSION_SCOPES)[number][] =
    scope === "all" ? TOOL_USAGE_SESSION_SCOPES : [scope];
  return scopes.map((name) => resolve(agentDirectory, "sessions", name));
}

export async function listViewableSessionDirectories(
  agentDirectory: string,
): Promise<PiSessionDirectory[]> {
  const [conversationDirectories, workerDirectories] = await Promise.all([
    listSessionDirectories(agentDirectory, "conversation"),
    listSessionDirectories(agentDirectory, "worker"),
  ]);
  return [...conversationDirectories, ...workerDirectories];
}

export async function listPiSessionFiles(
  agentDirectory: string,
  scope: ToolUsageScope = "conversation",
): Promise<string[]> {
  const directories = resolveToolUsageDirectories(agentDirectory, scope);
  const files = (
    await Promise.all(directories.map((directory) => listSessionFiles(directory)))
  ).flat();
  return files.toSorted((left, right) => left.localeCompare(right));
}

async function listSessionFiles(directory: string): Promise<string[]> {
  const entries = await readDirectoryEntries(directory);
  const nestedDirectories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => resolve(directory, entry.name));
  const nestedFiles = await Promise.all(nestedDirectories.map((nested) => listJsonlFiles(nested)));
  return [...jsonlFilesIn(directory, entries), ...nestedFiles.flat()];
}

async function listJsonlFiles(directory: string): Promise<string[]> {
  return jsonlFilesIn(directory, await readDirectoryEntries(directory));
}

function jsonlFilesIn(directory: string, entries: readonly Dirent[]): string[] {
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => resolve(directory, entry.name));
}

async function listSessionDirectories(
  agentDirectory: string,
  agentRole: ViewerSessionAgentRole,
): Promise<PiSessionDirectory[]> {
  const sessionsDirectory = resolve(agentDirectory, "sessions", agentRole);
  const entries = await readDirectoryEntries(sessionsDirectory);

  return entries
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const sessionKey = decodeSessionKey(entry.name);
      return sessionKey === undefined
        ? []
        : [{ agentRole, sessionKey, directory: resolve(sessionsDirectory, entry.name) }];
    });
}

async function readDirectoryEntries(directory: string): Promise<Dirent[]> {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isFileNotFound(error)) return [];
    throw error;
  }
}

function decodeSessionKey(directoryName: string): string | undefined {
  try {
    return decodeURIComponent(directoryName);
  } catch {
    return undefined;
  }
}
