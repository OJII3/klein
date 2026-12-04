export type HostCommandLocation = "worker-path" | "nix-profile" | "missing";

export interface HostCommandProbe {
  locate(command: string): HostCommandLocation;
}
