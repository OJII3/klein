import {
  DiscordOperatingState,
  type DiscordOperatingMode,
} from "@modules/discord/domain/discord-operating-state";

export interface DiscordOperatingStatus {
  readonly mode: DiscordOperatingMode;
  isActive(): boolean;
}

export interface DiscordOperatingLifecycle {
  readonly status: DiscordOperatingStatus;
  // External: DiscordJsService currently requires the mutable domain state to apply mode commands.
  readonly control: DiscordOperatingState;
}

export function createDiscordOperatingLifecycle(
  initialMode?: DiscordOperatingMode,
): DiscordOperatingLifecycle {
  const state = new DiscordOperatingState(initialMode);
  return {
    status: {
      get mode() {
        return state.mode;
      },
      isActive: () => state.isActive(),
    },
    control: state,
  };
}
