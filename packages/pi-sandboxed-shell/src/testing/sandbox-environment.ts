import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import type { SandboxEnvironment } from "../types";

export function createSandboxEnvironment(
  rootDirectory: string,
  userId: string,
): SandboxEnvironment {
  const userRoot = resolve(rootDirectory, "users", userId);
  const homeDirectory = resolve(userRoot, "home");
  return {
    userId,
    rootDirectory: userRoot,
    workspaceDirectory: resolve(userRoot, "workspace"),
    homeDirectory,
    binDirectory: resolve(homeDirectory, ".local", "bin"),
    credentialsDirectory: resolve(userRoot, "credentials"),
    temporaryDirectory: resolve(userRoot, "tmp"),
  };
}

export function ensureSandboxEnvironment(environment: SandboxEnvironment): SandboxEnvironment {
  for (const directory of [
    environment.rootDirectory,
    environment.workspaceDirectory,
    environment.homeDirectory,
    environment.binDirectory,
    environment.credentialsDirectory,
    environment.temporaryDirectory,
  ]) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
  return environment;
}
