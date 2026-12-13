import { resolve } from "node:path";

import {
  resolveInitiativeConfig as resolveApplicationInitiativeConfig,
  type InitiativeConfigInput,
  type ResolvedInitiativeConfig,
} from "../application/initiative-config";

type InitiativeConfigInputWithoutDirectories = Omit<
  InitiativeConfigInput,
  "goalsDirectory" | "plannerStateDirectory"
>;

export function resolveInitiativeConfig(
  input: InitiativeConfigInputWithoutDirectories,
  stateDir: string,
  proactivityEnabled: boolean,
): ResolvedInitiativeConfig {
  const { initiative } = input;
  return resolveApplicationInitiativeConfig(
    {
      ...input,
      goalsDirectory: resolve(initiative?.goalsDirectory ?? resolve(stateDir, "initiative/goals")),
      plannerStateDirectory: resolve(
        initiative?.plannerStateDirectory ?? resolve(stateDir, "initiative/planner"),
      ),
    },
    proactivityEnabled,
  );
}
