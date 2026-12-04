import { HOST_TOOL_CATALOG, type HostToolEntry } from "../domain/host-tool-catalog";
import type { HostToolListing } from "../domain/host-tool-listing";
import type { HostCommandProbe } from "../ports/host-command-probe";

export function listHostTools(
  probe: HostCommandProbe,
  catalog: readonly HostToolEntry[] = HOST_TOOL_CATALOG,
): HostToolListing {
  const available: HostToolEntry[] = [];
  const installedElsewhere: string[] = [];
  const missing: string[] = [];
  for (const entry of catalog) {
    switch (probe.locate(entry.command)) {
      case "worker-path":
        available.push(entry);
        break;
      case "nix-profile":
        installedElsewhere.push(entry.command);
        break;
      case "missing":
        missing.push(entry.command);
        break;
    }
  }
  return { available, installedElsewhere, missing };
}
