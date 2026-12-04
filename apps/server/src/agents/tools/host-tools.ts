import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { listHostTools } from "@modules/host-tooling/application/list-host-tools";
import { renderHostToolListing } from "@modules/host-tooling/domain/host-tool-listing";
import type { HostCommandProbe } from "@modules/host-tooling/ports/host-command-probe";

interface HostToolsDetails {
  readonly available: readonly string[];
  readonly installedElsewhere: readonly string[];
  readonly missing: readonly string[];
}

const hostToolsParameters = Type.Object({});

export function createHostTools(probe: HostCommandProbe) {
  return [
    defineTool<typeof hostToolsParameters, HostToolsDetails>({
      name: "host_tools",
      label: "List Host Tools",
      description:
        "List command-line tools installed on this machine that a worker can run, with a one-line purpose and example usage for each. Use it when the owner names a tool you do not recognize or asks whether something is possible on this machine, then delegate to a worker with the right command instead of asking how.",
      parameters: hostToolsParameters,
      exposure: "deferred",
      async execute() {
        const listing = listHostTools(probe);
        return {
          content: [{ type: "text", text: renderHostToolListing(listing) }],
          details: {
            available: listing.available.map((entry) => entry.command),
            installedElsewhere: listing.installedElsewhere,
            missing: listing.missing,
          },
        };
      },
    }),
  ];
}
