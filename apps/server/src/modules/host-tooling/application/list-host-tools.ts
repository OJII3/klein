import { HOST_TOOL_CATALOG, type HostToolEntry } from "../domain/host-tool-catalog";
import type { HostToolListing } from "../domain/host-tool-listing";
import type { HostCommandProbe } from "../ports/host-command-probe";

export function listHostTools(
  probe: HostCommandProbe,
  catalog: readonly HostToolEntry[] = HOST_TOOL_CATALOG,
): HostToolListing {
  const available: HostToolEntry[] = [];
  const missing: string[] = [];
  for (const entry of catalog) {
    if (probe.isExecutable(entry.command)) available.push(entry);
    else missing.push(entry.command);
  }
  return { available, missing };
}
