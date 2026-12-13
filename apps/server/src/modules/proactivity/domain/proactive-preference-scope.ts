import { accessScopeUserId, type AccessScope } from "@shared/kernel/access";

import { ProactivePreferenceError } from "./proactive-preference";

export interface ProactivePreferenceTarget {
  readonly channelId: string;
  readonly accessScope: AccessScope;
}

export function proactivePreferenceKey(target: ProactivePreferenceTarget): string {
  if (target.accessScope === "public") {
    return `channel-${encodeURIComponent(target.channelId)}`;
  }
  const userId = accessScopeUserId(target.accessScope);
  if (userId === undefined) {
    throw new ProactivePreferenceError("invalid_preference_target", target.accessScope);
  }
  return `user-${encodeURIComponent(userId)}`;
}
