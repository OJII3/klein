import type { ProactiveDeliveryMode } from "./proactive-preferences";

export interface DeliveryDecision {
  readonly mode: ProactiveDeliveryMode;
  readonly reason: string;
}
