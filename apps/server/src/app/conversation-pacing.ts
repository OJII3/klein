export const MAX_CONSECUTIVE_SPONTANEOUS_REPLIES = 2;
export const SPONTANEOUS_COOLDOWN_MESSAGES = 3;
export const SILENT_RESET_THRESHOLD = 2;

export const SPONTANEOUS_REPLY_PACING_GUIDANCE =
  "You already chimed in unprompted on a recent message, and the latest message did not mention or reply to you. Stay silent unless the speaker is clearly continuing an exchange with you.";

interface PacingState {
  unacknowledgedSpontaneousCount: number;
  silentSinceSpontaneous: number;
  cooldownRemaining: number;
}

export type PacingDecision =
  | { readonly action: "reply-allowed"; readonly addressed: boolean }
  | { readonly action: "allow-with-caution"; readonly consecutiveCount: number }
  | { readonly action: "suppress"; readonly reason: "cooldown" };

export class ConversationPacingTracker {
  private readonly channels = new Map<string, PacingState>();

  evaluateIncoming(channelId: string, addressedToSelf: boolean): PacingDecision {
    if (addressedToSelf) {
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
    input: { readonly addressedToSelf: boolean; readonly sentReply: boolean },
  ): void {
    if (input.addressedToSelf) {
      this.channels.delete(channelId);
      return;
    }

    const state = this.channels.get(channelId) ?? {
      unacknowledgedSpontaneousCount: 0,
      silentSinceSpontaneous: 0,
      cooldownRemaining: 0,
    };

    if (input.sentReply) {
      state.unacknowledgedSpontaneousCount += 1;
      state.silentSinceSpontaneous = 0;
      if (state.unacknowledgedSpontaneousCount >= MAX_CONSECUTIVE_SPONTANEOUS_REPLIES) {
        state.cooldownRemaining = SPONTANEOUS_COOLDOWN_MESSAGES;
      }
      this.channels.set(channelId, state);
      return;
    }

    if (state.unacknowledgedSpontaneousCount > 0) {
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
