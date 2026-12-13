import type { HostToolEntry } from "../domain/host-tool-catalog";
import {
  listHostTools as listCatalogTools,
  type HostToolListing,
} from "../domain/host-tool-listing";
import type { HostCommandProbe } from "../ports/host-command-probe";

export function listHostTools(
  probe: HostCommandProbe,
  catalog?: readonly HostToolEntry[],
): HostToolListing {
  return catalog === undefined
    ? listCatalogTools((command) => probe.locate(command))
    : listCatalogTools((command) => probe.locate(command), catalog);
}
