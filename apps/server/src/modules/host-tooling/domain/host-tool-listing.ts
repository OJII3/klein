import { HOST_TOOL_AREA_ORDER, HOST_TOOL_CATALOG, type HostToolEntry } from "./host-tool-catalog";

export type HostCommandLocation = "worker-path" | "nix-profile" | "missing";

export type HostCommandLocator = (command: string) => HostCommandLocation;

export interface HostToolListing {
  readonly available: readonly HostToolEntry[];
  readonly installedElsewhere: readonly string[];
  readonly missing: readonly string[];
}

export const MAX_LISTED_HOST_TOOLS = 18;

export function renderHostToolListing(listing: HostToolListing): string {
  const listed = listing.available
    .toSorted(
      (left, right) =>
        HOST_TOOL_AREA_ORDER.indexOf(left.area) - HOST_TOOL_AREA_ORDER.indexOf(right.area),
    )
    .slice(0, MAX_LISTED_HOST_TOOLS);
  const lines = listed.map(
    (entry) =>
      `- \`${entry.command}\` — ${entry.purpose}; \`${entry.usage}\`${
        entry.caveat ? ` (${entry.caveat})` : ""
      }`,
  );
  if (listed.length < listing.available.length) {
    const unlisted = listing.available
      .filter((entry) => !listed.includes(entry))
      .map((entry) => `\`${entry.command}\``);
    lines.push(`Also present but not shown: ${unlisted.join(", ")}.`);
  }
  if (listing.installedElsewhere.length > 0) {
    const commands = listing.installedElsewhere.map((command) => `\`${command}\``).join(", ");
    lines.push(
      `Installed outside the worker PATH (use the absolute path, for example \`~/.nix-profile/bin/${listing.installedElsewhere[0]}\`): ${commands}.`,
    );
  }
  if (listing.missing.length > 0) {
    lines.push(
      `Not installed here: ${listing.missing.map((command) => `\`${command}\``).join(", ")}.`,
    );
  }
  lines.push("Anything not listed can be checked with `command -v <tool>` in a worker.");
  return lines.join("\n");
}

export function listHostTools(
  locate: HostCommandLocator,
  catalog: readonly HostToolEntry[] = HOST_TOOL_CATALOG,
): HostToolListing {
  const available: HostToolEntry[] = [];
  const installedElsewhere: string[] = [];
  const missing: string[] = [];
  for (const entry of catalog) {
    switch (locate(entry.command)) {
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
