export const MAX_CONSECUTIVE_SPONTANEOUS_REPLIES = 8;
export const MAX_CONSECUTIVE_BOT_REPLIES = 2;
export const SPONTANEOUS_COOLDOWN_MESSAGES = 3;
export const SILENT_RESET_THRESHOLD = 1;

export function formatSpontaneousReplyPacingGuidance(consecutiveCount: number): string {
  if (consecutiveCount <= 1) {
    return (
      "You replied on the previous unaddressed message. Continue only if the latest message " +
      "stays on the same context or continues that exchange with you; if the topic changed or " +
      "you were ignored, stay silent."
    );
  }

  return (
    `You have replied ${consecutiveCount} consecutive times without an explicit mention or reply. ` +
    "Keep replying only if the speaker is clearly continuing the same context with you; " +
    "as soon as the topic shifts or they stop engaging with you, stay silent."
  );
}

interface PacingState {
  unacknowledgedSpontaneousCount: number;
  consecutiveBotReplies: number;
  silentSinceSpontaneous: number;
  cooldownRemaining: number;
}

export type PacingDecision =
  | { readonly action: "reply-allowed"; readonly addressed: boolean }
  | { readonly action: "allow-with-caution"; readonly consecutiveCount: number }
  | { readonly action: "suppress"; readonly reason: "cooldown" };

export class ConversationPacingTracker {
  private readonly channels = new Map<string, PacingState>();

  evaluateIncoming(
    channelId: string,
    input: { readonly addressedToSelf: boolean; readonly fromBot?: boolean },
  ): PacingDecision {
    if (input.addressedToSelf) {
      this.channels.delete(channelId);
      return { action: "reply-allowed", addressed: true };
    }

    const state = this.channels.get(channelId);
    if (!state) {
      return { action: "reply-allowed", addressed: false };
    }

    if (state.cooldownRemaining > 0) {
      state.cooldownRemaining -= 1;
      if (state.cooldownRemaining === 0) {
        this.channels.delete(channelId);
      }
      return { action: "suppress", reason: "cooldown" };
    }

    if (input.fromBot && state.consecutiveBotReplies >= MAX_CONSECUTIVE_BOT_REPLIES) {
      return { action: "suppress", reason: "cooldown" };
    }

    if (state.unacknowledgedSpontaneousCount >= 1) {
      return {
        action: "allow-with-caution",
        consecutiveCount: state.unacknowledgedSpontaneousCount,
      };
    }

    return { action: "reply-allowed", addressed: false };
  }

  recordOutcome(
    channelId: string,
    input: {
      readonly addressedToSelf: boolean;
      readonly sentReply: boolean;
      readonly fromBot?: boolean;
    },
  ): void {
    if (input.addressedToSelf) {
      this.channels.delete(channelId);
      return;
    }

    const state = this.channels.get(channelId) ?? {
      unacknowledgedSpontaneousCount: 0,
      consecutiveBotReplies: 0,
      silentSinceSpontaneous: 0,
      cooldownRemaining: 0,
    };

    if (input.sentReply) {
      state.unacknowledgedSpontaneousCount += 1;
      state.consecutiveBotReplies = input.fromBot ? state.consecutiveBotReplies + 1 : 0;
      state.silentSinceSpontaneous = 0;
      if (
        state.unacknowledgedSpontaneousCount >= MAX_CONSECUTIVE_SPONTANEOUS_REPLIES ||
        (input.fromBot && state.consecutiveBotReplies >= MAX_CONSECUTIVE_BOT_REPLIES)
      ) {
        state.cooldownRemaining = SPONTANEOUS_COOLDOWN_MESSAGES;
      }
      this.channels.set(channelId, state);
      return;
    }

    if (state.unacknowledgedSpontaneousCount > 0 || state.consecutiveBotReplies > 0) {
      state.silentSinceSpontaneous += 1;
      if (state.silentSinceSpontaneous >= SILENT_RESET_THRESHOLD) {
        this.channels.delete(channelId);
      } else {
        this.channels.set(channelId, state);
      }
    }
  }

  clear(): void {
    this.channels.clear();
  }
}
