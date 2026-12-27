export const MAX_CONSECUTIVE_BOT_REPLIES = 2;
export const SILENT_RESET_THRESHOLD = 1;
export const SPONTANEOUS_PACING_WINDOW_MS = 30 * 60 * 1_000;

export function formatSpontaneousReplyPacingGuidance(consecutiveCount: number): string {
  if (consecutiveCount <= 1) {
    return (
      "You replied to the previous unaddressed message without being mentioned or directly replied to. " +
      "Call `discord_silent` unless this message is clearly directed at you or responds to what you just said. " +
      "Do not treat same-topic monologues, status updates, chatter for others, or bare link posts as engagement with you."
    );
  }

  return (
    `You have already replied ${consecutiveCount} consecutive times without being mentioned or directly replied to. ` +
    "Default to calling `discord_silent`: respond only if the speaker is clearly talking to you or directly responding to your previous message, " +
    "never to monologues, status updates, chatter for others, or bare URLs."
  );
}

interface PacingState {
  unacknowledgedSpontaneousCount: number;
  consecutiveBotReplies: number;
  silentSinceSpontaneous: number;
  lastReplyAtMs: number;
}

export type PacingDecision =
  | { readonly action: "reply-allowed"; readonly addressed: boolean }
  | { readonly action: "allow-with-caution"; readonly consecutiveCount: number }
  | { readonly action: "suppress"; readonly reason: "bot-loop" };

export class ConversationPacingTracker {
  private readonly channels = new Map<string, PacingState>();

  evaluateIncoming(
    channelId: string,
    input: { readonly addressedToSelf: boolean; readonly fromBot?: boolean },
    nowMs = Date.now(),
  ): PacingDecision {
    if (input.addressedToSelf) {
      this.channels.delete(channelId);
      return { action: "reply-allowed", addressed: true };
    }

    const state = this.getActiveState(channelId, nowMs);
    if (!state) {
      return { action: "reply-allowed", addressed: false };
    }

    // Why: two bots replying to each other can loop indefinitely without human intervention.
    if (input.fromBot && state.consecutiveBotReplies >= MAX_CONSECUTIVE_BOT_REPLIES) {
      return { action: "suppress", reason: "bot-loop" };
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
    nowMs = Date.now(),
  ): void {
    if (input.addressedToSelf) {
      this.channels.delete(channelId);
      return;
    }

    const state = this.getActiveState(channelId, nowMs) ?? {
      unacknowledgedSpontaneousCount: 0,
      consecutiveBotReplies: 0,
      silentSinceSpontaneous: 0,
      lastReplyAtMs: nowMs,
    };

    if (input.sentReply) {
      state.unacknowledgedSpontaneousCount += 1;
      state.consecutiveBotReplies = input.fromBot ? state.consecutiveBotReplies + 1 : 0;
      state.silentSinceSpontaneous = 0;
      state.lastReplyAtMs = nowMs;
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

  private getActiveState(channelId: string, nowMs: number): PacingState | undefined {
    const state = this.channels.get(channelId);
    if (!state) return undefined;
    if (nowMs - state.lastReplyAtMs >= SPONTANEOUS_PACING_WINDOW_MS) {
      this.channels.delete(channelId);
      return undefined;
    }
    return state;
  }
}
