export interface HostCommandProbe {
  isExecutable(command: string): boolean;
}
