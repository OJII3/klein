import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

import type { HostCommandProbe } from "../ports/host-command-probe";

export class PathHostCommandProbe implements HostCommandProbe {
  readonly #pathValue: string | undefined;

  constructor(pathValue: string | undefined = process.env.PATH) {
    this.#pathValue = pathValue;
  }

  isExecutable(command: string): boolean {
    for (const directory of (this.#pathValue ?? "").split(delimiter)) {
      if (!directory) continue;
      try {
        accessSync(join(directory, command), constants.X_OK);
        return true;
      } catch {}
    }
    return false;
  }
}
