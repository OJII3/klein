import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import type { HostCommandLocation, HostCommandProbe } from "../ports/host-command-probe";

export class PathHostCommandProbe implements HostCommandProbe {
  readonly #pathValue: string | undefined;
  readonly #nixProfileBinDirectory: string;

  constructor(
    pathValue: string | undefined = process.env.PATH,
    nixProfileBinDirectory: string = join(homedir(), ".nix-profile", "bin"),
  ) {
    this.#pathValue = pathValue;
    this.#nixProfileBinDirectory = nixProfileBinDirectory;
  }

  locate(command: string): HostCommandLocation {
    for (const directory of (this.#pathValue ?? "").split(delimiter)) {
      if (!directory) continue;
      if (isExecutable(join(directory, command))) return "worker-path";
    }
    return isExecutable(join(this.#nixProfileBinDirectory, command)) ? "nix-profile" : "missing";
  }
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
