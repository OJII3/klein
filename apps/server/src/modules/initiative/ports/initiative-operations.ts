import type { WorkerResult } from "@shared/contracts/worker-control";
import type { DeliveryDecision } from "@modules/proactivity/domain/proactive-delivery-policy";
import type { ProactiveSignal } from "@modules/proactivity/domain/proactive-signal";
import type { AccessScope } from "@shared/kernel/access";

import type {
  InitiativeGoal,
  InitiativeGoalDelivery,
  InitiativeGoalRisk,
} from "../domain/initiative-goal";

export interface InitiativeGoalResult {
  readonly goal: InitiativeGoal;
  readonly decision: DeliveryDecision;
  readonly signal: ProactiveSignal;
  readonly resultText: string;
  readonly failed: boolean;
}

export interface IgnoredInitiativeGoalResult {
  readonly ignored: true;
  readonly reason: string;
}

export type InitiativeWorkerResult = InitiativeGoalResult | IgnoredInitiativeGoalResult;

export interface ConversationGoalInput {
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly title: string;
  readonly rationale: string;
  readonly plan: string;
  readonly dueAt: string;
  readonly expiresAt?: string;
  readonly risk?: InitiativeGoalRisk;
  readonly delivery?: InitiativeGoalDelivery;
  readonly sourceMessageIds?: readonly string[];
  readonly now?: number;
}

export interface InitiativeGoalTools {
  createGoalFromConversation(input: ConversationGoalInput): Promise<InitiativeGoal>;
  listGoals(channelId: string, accessScope: AccessScope): Promise<readonly InitiativeGoal[]>;
  dismissGoal(channelId: string, accessScope: AccessScope, id: string): Promise<boolean>;
}

export interface InitiativeWorkerResultHandler {
  handleWorkerResult(result: WorkerResult): Promise<InitiativeWorkerResult | undefined>;
  markResultDelivered(goalId: string): Promise<void>;
}
