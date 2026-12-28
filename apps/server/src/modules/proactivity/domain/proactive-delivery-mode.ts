import type { ProactiveDeliveryMode } from "@shared/model/proactivity/proactive-preferences";
import type { ProactiveUrgency } from "@shared/model/proactivity/proactive-signal";

export interface ProactiveDeliveryModeBehavior {
  readonly urgency: ProactiveUrgency;
  readonly interrupts: boolean;
  readonly attaches: boolean;
  readonly digests: boolean;
  readonly silent: boolean;
  readonly requiresDigestAt: boolean;
}

export const PROACTIVE_DELIVERY_MODE_BEHAVIOR: Readonly<
  Record<ProactiveDeliveryMode, ProactiveDeliveryModeBehavior>
> = {
  interrupt: {
    urgency: "now",
    interrupts: true,
    attaches: false,
    digests: false,
    silent: false,
    requiresDigestAt: false,
  },
  attach: {
    urgency: "today",
    interrupts: false,
    attaches: true,
    digests: false,
    silent: false,
    requiresDigestAt: false,
  },
  digest: {
    urgency: "digest",
    interrupts: false,
    attaches: false,
    digests: true,
    silent: false,
    requiresDigestAt: true,
  },
  silent: {
    urgency: "silent",
    interrupts: false,
    attaches: false,
    digests: false,
    silent: true,
    requiresDigestAt: false,
  },
};

export function describeDeliveryMode(mode: ProactiveDeliveryMode): ProactiveDeliveryModeBehavior {
  return PROACTIVE_DELIVERY_MODE_BEHAVIOR[mode];
}
