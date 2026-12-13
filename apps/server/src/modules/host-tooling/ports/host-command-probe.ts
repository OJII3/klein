import type { HostCommandLocation } from "../domain/host-tool-listing";

export type { HostCommandLocation } from "../domain/host-tool-listing";

export interface HostCommandProbe {
  locate(command: string): HostCommandLocation;
}
