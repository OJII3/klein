import type { ModelConfiguration } from "@shared/contracts/model-configuration";

const DEFAULT_PLAN_AFTER_IDLE_MINUTES = 30;
const DEFAULT_PLAN_WITHIN_HOURS = 48;
const DEFAULT_MAX_MESSAGES = 80;
const DEFAULT_MAX_PLANS_PER_DAY = 12;
const DEFAULT_MAX_GOALS_PER_DAY = 4;
const DEFAULT_MAX_ACTIVE_GOALS = 3;
const DEFAULT_MAX_GOALS_PER_PLAN = 2;
const DEFAULT_START_LEAD_MINUTES = 2;
const MINUTE_MS = 60 * 1_000;

export type InitiativeApprovalMode = "auto" | "propose" | "off";

export interface InitiativeFeatureConfig {
  readonly enabled: boolean;
  readonly goalsDirectory?: string;
  readonly plannerStateDirectory?: string;
  readonly llm?: ModelConfiguration;
  readonly planAfterIdleMinutes?: number;
  readonly planWithinHours?: number;
  readonly maxMessages?: number;
  readonly maxPlansPerDay?: number;
  readonly maxGoalsPerDay?: number;
  readonly maxActiveGoals?: number;
  readonly maxGoalsPerPlan?: number;
  readonly startLeadMinutes?: number;
  readonly approval?: InitiativeApprovalMode;
}

export interface InitiativeConfigInput {
  readonly initiative: InitiativeFeatureConfig | undefined;
  readonly llm: ModelConfiguration;
  readonly goalsDirectory: string;
  readonly plannerStateDirectory: string;
}

export interface ResolvedInitiativeConfig {
  readonly enabled: boolean;
  readonly goalsDirectory: string;
  readonly plannerStateDirectory: string;
  readonly llm: ModelConfiguration;
  readonly planAfterIdleMinutes: number;
  readonly planWithinHours: number;
  readonly maxMessages: number;
  readonly maxPlansPerDay: number;
  readonly maxGoalsPerDay: number;
  readonly maxActiveGoals: number;
  readonly maxGoalsPerPlan: number;
  readonly startLeadMs: number;
  readonly approval: InitiativeApprovalMode;
}

export function resolveInitiativeConfig(
  input: InitiativeConfigInput,
  proactivityEnabled: boolean,
): ResolvedInitiativeConfig {
  const { initiative, llm: fallbackLlm } = input;
  const llm = initiative?.llm ?? fallbackLlm;
  const enabled = proactivityEnabled && (initiative?.enabled ?? false);
  if (enabled && initiative?.approval === "propose") {
    throw new Error(
      "features.proactivity.initiative.approval: propose is not implemented yet; use auto or off",
    );
  }

  return {
    enabled,
    goalsDirectory: input.goalsDirectory,
    plannerStateDirectory: input.plannerStateDirectory,
    llm: {
      provider: llm.provider,
      model: llm.model,
      ...(llm.thinkingLevel !== undefined ? { thinkingLevel: llm.thinkingLevel } : {}),
    },
    planAfterIdleMinutes: initiative?.planAfterIdleMinutes ?? DEFAULT_PLAN_AFTER_IDLE_MINUTES,
    planWithinHours: initiative?.planWithinHours ?? DEFAULT_PLAN_WITHIN_HOURS,
    maxMessages: initiative?.maxMessages ?? DEFAULT_MAX_MESSAGES,
    maxPlansPerDay: initiative?.maxPlansPerDay ?? DEFAULT_MAX_PLANS_PER_DAY,
    maxGoalsPerDay: initiative?.maxGoalsPerDay ?? DEFAULT_MAX_GOALS_PER_DAY,
    maxActiveGoals: initiative?.maxActiveGoals ?? DEFAULT_MAX_ACTIVE_GOALS,
    maxGoalsPerPlan: initiative?.maxGoalsPerPlan ?? DEFAULT_MAX_GOALS_PER_PLAN,
    startLeadMs: (initiative?.startLeadMinutes ?? DEFAULT_START_LEAD_MINUTES) * MINUTE_MS,
    approval: initiative?.approval ?? "auto",
  };
}
