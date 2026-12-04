import { HOST_TOOL_AREA_ORDER, type HostToolEntry } from "./host-tool-catalog";

export interface HostToolListing {
  readonly available: readonly HostToolEntry[];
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
  const availability = [
    listing.missing.length > 0
      ? `Not found here: ${listing.missing.map((command) => `\`${command}\``).join(", ")}.`
      : "Not found here: none.",
  ];
  if (listed.length < listing.available.length) {
    const unlisted = listing.available
      .filter((entry) => !listed.includes(entry))
      .map((entry) => `\`${entry.command}\``);
    availability.push(`Also present but not shown: ${unlisted.join(", ")}.`);
  }
  lines.push(availability.join(" "));
  lines.push("Anything not listed can be checked with `command -v <tool>` in a worker.");
  return lines.join("\n");
}
